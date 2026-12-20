"""Claude Code's per-login local index and shared transcript storage."""
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
import ctypes
import os
import stat
import re
import shutil
import uuid

import codex_sync as cx
import desktop as desk
import exchange_text as text
from library import pointer, UUID, read_json, path_name, fork_source


@contextmanager
def locked():
    """Serialize with ClaudeMulti's existing prelaunch sync and undo."""
    api=ctypes.WinDLL('kernel32',use_last_error=True)
    api.CreateMutexW.restype=ctypes.c_void_p
    handle=ctypes.c_void_p(api.CreateMutexW(None,False,r'Local\ClaudeMulti.Sync'))
    if not handle.value:raise ctypes.WinError(ctypes.get_last_error())
    try:
        if api.WaitForSingleObject(handle,5000) not in (0,128):raise ValueError('Claude 同步正在运行')
        try:yield
        finally:api.ReleaseMutex(handle)
    finally:api.CloseHandle(handle)


def local(base,*parts):
    path=base.joinpath(*parts)
    if (not path.is_relative_to(base) or '..' in path.parts or
            path.resolve()!=base.resolve().joinpath(*parts) or path.is_symlink()):
        raise ValueError('Claude 本地记录路径异常')
    return path


def login(p):
    try:
        obj=read_json(p['dir']/'config.json')
        owner=obj.get('lastKnownAccountUuid')
        org=obj.get('lastActiveOrgUuid')
        if not UUID.fullmatch(str(owner)):return None
        root=local(p['dir'],'claude-code-sessions',owner)
        if not org:
            orgs=[x.name for x in root.glob('*') if x.is_dir() and UUID.fullmatch(x.name)]
            if len(orgs)==1:org=orgs[0]
        if not UUID.fullmatch(str(org)):return None
        leaf=local(p['dir'],'claude-code-sessions',owner,org)
        return leaf if leaf.is_dir() else None
    except (ValueError,AttributeError,OSError):return None


def directory(cwd):
    d=Path(cwd)
    if not d.is_absolute() or d.drive.startswith('\\\\') or '..' in d.parts:
        raise ValueError('Claude 本地目录无效')
    # Claude Code escapes each non-ASCII-alphanumeric UTF-16 unit separately.
    units=cwd.encode('utf-16-le')
    name=''.join(chr(unit) if unit<128 and chr(unit).isalnum() else '-'
                 for unit in (lo+256*hi for lo,hi in zip(units[::2],units[1::2])))
    if len(name)>200:raise ValueError('Claude 项目路径较长，无法安全推断目录')
    return name


def transcript(home,cwd,sid):
    if not UUID.fullmatch(sid):raise ValueError('会话编号不合法')
    return local(home,'projects',directory(cwd),sid+'.jsonl')


def scan(leaf,*,directories=False):
    # Windows returns name, attributes and timestamps together. Check each
    # component as we descend instead of resolving every ancestor of every
    # pointer again for each incoming transcript. Never follow a reparse point.
    with os.scandir(leaf) as stream:
        for e in stream:
            if directories:
                if not e.is_dir(follow_symlinks=False):continue
            elif not (e.name.lower().startswith('local_') and e.name.lower().endswith('.json')):continue
            s=e.stat(follow_symlinks=False)
            if s.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                raise ValueError('Claude 索引包含重定向，未读写共享记录')
            if directories or stat.S_ISREG(s.st_mode):yield leaf/e.name,s.st_mtime_ns


def records(p,leaf):
    # login() already validated the directory and its ancestors.
    index={}
    for f,mtime in scan(leaf):
        obj=pointer(f,mtime)
        sid=obj.get('cliSessionId')
        if not UUID.fullmatch(str(sid)):continue
        if sid in index or not re.fullmatch(r'local_[a-zA-Z0-9_-]+\.json',f.name):
            index[sid]=None
            continue
        cwd=path_name(obj.get('cwd') or '')
        try:
            body=transcript(p['home'],cwd,sid)
            index[sid]=dict(sid=sid,cwd=cwd,pointer=f,body=body,nativeFork=fork_source(obj),archived=obj.get('isArchived',False),
                title=' '.join(str(obj.get('title') or '').split())[:180] or '会话 '+sid[:8],
                created=int(obj.get('createdAt') or 0),updated=int(obj.get('lastActivityAt') or 0))
        except (OSError,TypeError,ValueError):index[sid]=None
    return index


def guarded(p,leaf):
    if not leaf or login(p)!=leaf:raise ValueError('Claude 登录或组织已变化，请重新检测')
    if desk.locked(p['dir']):raise ValueError('请先完全退出目标 Claude，包括托盘')


def mark_manual(sid):
    # Newly converted conversations must not leak to unselected logins via
    # the old automatic all-Claude union on the very next launch.
    path=desk.OLD/'relay-manual.json'
    ids=read_json(path) if path.exists() else {}
    if not isinstance(ids,dict):raise ValueError('Claude 手动同步范围异常')
    if sid not in ids:
        ids[sid]=True
        desk.save(path,ids)


def new_record(job,rows,parent):
    when=lambda ts:int(datetime.fromisoformat(ts).timestamp()*1000)
    first=when(rows[0][2])
    end=when(rows[-1][2])
    name=job['name'][:-5]
    cwd=job['cwd']
    return dict(recordKind='ccd',sessionId=name,cliSessionId=job['sid'],cwd=cwd,originCwd=cwd,
                folderPlace=dict(cwd=cwd,realPath=cwd),createdAt=first,lastActivityAt=end,
                lastTurnEdgeAt=end,completedTurns=sum(role=='user' for role,_,_ in rows),
                title=job['title'],titleSource='auto',permissionMode='default',isArchived=False,
                isStarred=False,bridgeSessionIds=[],remoteMcpServersConfig=[],sessionPermissionUpdates=[],
                alwaysAllowedReasons=[],lastAssistantUuid=parent if rows[-1][0]=='assistant' else None,
                lastAssistantCliSessionId=job['sid'])


def stamp(path):
    return cx.signature(path) if path.is_file() else '-'


def digest(path):
    return cx.checksum(path) if path.is_file() else None


def replace(path,source,old_hash):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_name('.'+uuid.uuid4().hex+'.tmp')
    try:
        with source.open('rb') as f,tmp.open('xb') as out:shutil.copyfileobj(f,out)
        if digest(path)!=old_hash:raise ValueError('目标内容已变化，已保留')
        if old_hash is None:tmp.rename(path)
        else:os.replace(tmp,path)
    finally:
        if tmp.is_file():tmp.unlink()


def rollback(profiles,p,leaf,entry,root,target,body):
    """A crash can happen between either atomic rename and its ledger update.
    Only files in one of our two known states are safe to touch. Check every
    needed backup first so that a failed preflight never removes the pointer.
    """
    guarded(p,leaf)
    index_now,body_now=digest(target),digest(body)
    index_old,index_new=entry['pointerBefore'],entry['pointerAfter']
    body_old,body_new=entry['bodyBefore'],entry['bodyAfter']
    if index_now not in (index_old,index_new) or body_now not in (body_old,body_new):
        return False
    if entry.get('ok') and (index_now!=index_new or body_now!=body_new):
        # Partial undo may have already restored the pointer. An independent
        # edit or deletion, on the other hand, must be preserved.
        if not entry.get('undoing'):return False
    revert_index=index_now!=index_old
    revert_body=entry['touched'] and body_now!=body_old
    if revert_body:
        if body_old:
            approved=entry.get('readers',{})
            if other_readers(profiles,entry['sid'],target,approved)!=approved:return False
        elif next(consumers(profiles,entry['sid'],target),None):
            # A second, independent recipient still needs the common transcript.
            revert_body=False
    if revert_index and index_old and digest(root/'before.json')!=index_old:
        raise ValueError('原始指针备份不符')
    if revert_body and body_old and digest(root/'before.jsonl')!=body_old:
        raise ValueError('原始正文备份不符')
    def revert(path,previous,current,ext):
        guarded(p,leaf)
        if previous:
            replace(path,root/('before.'+ext),current)
        else:
            replica=root/('removed.'+ext)
            shutil.copyfile(path,replica)
            if digest(replica)!=current or digest(path)!=current:raise ValueError('撤销时内容已变化')
            path.unlink()
    if revert_index:revert(target,index_old,index_new,'json')
    if revert_body:revert(body,body_old,body_new,'jsonl')
    return True


def publish(profiles,p,leaf,job,batch,history,group,rows,check):
    """Back up before every mutation. A shared transcript is written only once."""
    guarded(p,leaf)
    sid=job['sid']
    target=local(p['dir'],*leaf.relative_to(p['dir']).parts,job['name'])
    body=transcript(p['home'],job['cwd'],sid)
    if stamp(target)!=job['toIndex']:raise ValueError('目标索引已变化')
    if any(x!=target and pointer(x,mtime).get('cliSessionId')==sid
            for x,mtime in scan(leaf)):raise ValueError('目标存在相同会话')
    root=cx.job_path(batch['id'],sid)
    root.mkdir(parents=True,exist_ok=False)
    old=read_json(target) if target.exists() else None
    if old and (old.get('isArchived') or old.get('cliSessionId')!=sid):raise ValueError('目标已归档或编号冲突')
    if old:shutil.copyfile(target,root/'before.json')
    prior=digest(root/'before.json')
    before_body=digest(body)
    incoming=root/'incoming.jsonl'
    if rows is None:
        # Same-platform copies use the existing shared body and retain the
        # receiving login's bridge IDs / local preferences on progress updates.
        src=read_json(job['ptr'])
        if src.get('cliSessionId')!=sid or src.get('isArchived'):raise ValueError('来源索引已变化')
        if old:
            obj=old.copy()
            for name in ('title','titleSource','lastActivityAt','lastTurnEdgeAt','lastAssistantUuid',
                         'lastAssistantCliSessionId','completedTurns'):
                if name in src:obj[name]=src[name]
        else:
            obj={**src,'bridgeSessionIds':[],'remoteMcpServersConfig':[],'sessionPermissionUpdates':[],'alwaysAllowedReasons':[],
                 'bypassChosenInApp':False,'autoChosenInApp':False,'permissionMode':'default'}
        if not before_body:raise ValueError('本地找不到 Claude 会话正文')
    else:
        if stamp(body)!=job['toBody'] and not (before_body and any(
            b.get('run')==batch.get('run') and b['source']==batch['source'] and any(e['sid']==sid and e.get('ok') and
            not e.get('undone') and e.get('bodyAfter')==before_body for e in b.get('claude',[]))
            for b in history)):
            raise ValueError('共享正文已变化，请重新检测')
        previous,parent=[],None
        if before_body:previous,parent=text.read(body,'claude',sid,job['fallback'])
        delta=text.difference(rows,previous)
        if len(previous)>len(rows):raise ValueError('共享正文有更新，已保留')
        if delta:
            if before_body:
                if not job.get('append') or stamp(body)!=job['toBody'] or not parent:
                    raise ValueError('共享正文已有变化，已保留')
                shutil.copyfile(body,root/'before.jsonl')
                shutil.copyfile(root/'before.jsonl',incoming)
                if digest(incoming)!=before_body:raise ValueError('备份时正文已变化')
            parent=text.claude(incoming,sid,job['cwd'],delta,len(previous),parent)
        obj=new_record(job,rows,parent)
        if old:
            keep=old.copy()
            for name in ('lastActivityAt','lastTurnEdgeAt','completedTurns','lastAssistantUuid','lastAssistantCliSessionId'):
                keep[name]=obj[name]
            obj=keep
    new=root/'incoming.json'
    new.write_bytes(text.encode(obj))
    entry=dict(sid=sid,owner=leaf.parent.name,org=leaf.name,file=target.name,cwd=job['cwd'],
               pointerBefore=prior,pointerAfter=digest(new),bodyBefore=before_body,
               bodyAfter=digest(incoming) or before_body,touched=incoming.exists(),ok=False)
    if rows is not None:
        entry['project']={k:group.get(k) for k in ('id','name','roots','origin','unassigned')}
    if job.get('branch'):entry['branch']=job['branch']
    entry['sourceTag']=job['sourceTag']
    check()
    guarded(p,leaf)
    if digest(target)!=prior or digest(body)!=before_body:raise ValueError('Claude 会话正在变化')
    if rows is not None:
        # A missing body can still have an older registry pointer. Creating
        # it would also make that other login's conversation visible again.
        if not before_body and incoming.exists() and next(consumers(profiles,sid,target),None):
            raise ValueError('另一个 Claude 登录仍引用缺失的正文，未恢复共享内容')
        if job.get('append') and incoming.exists():
            approved=job.get('readers',{})
            if other_readers(profiles,sid,target,approved)!=approved:
                raise ValueError('共享此正文的 Claude 账号发生了变化，请重新检测')
            entry['readers']=approved
        mark_manual(sid)
    batch['claude'].append(entry)
    desk.save(cx.LEDGER,history)
    try:
        if incoming.exists():replace(body,incoming,before_body)
        guarded(p,leaf)
        replace(target,new,prior)
        saved=read_json(target)
        if (saved['cliSessionId']!=sid or Path(path_name(saved['cwd']))!=Path(job['cwd']) or
                digest(body)!=entry['bodyAfter'] or digest(target)!=entry['pointerAfter']):
            raise ValueError('未能回读 Claude 项目或会话')
        if rows is not None:
            actual,_=text.read(body,'claude',sid,job['fallback'])
            if [x[:2] for x in actual]!=[x[:2] for x in rows]:raise ValueError('Claude 文字回读不一致')
        entry['ok']=True
        entry['bodyTag']=stamp(body)
        desk.save(cx.LEDGER,history)
    except Exception as original:
        entry['ok']=False
        try:
            if rollback(profiles,p,leaf,entry,root,target,body):
                entry['undone']=True
            else:entry['protected']=True
            desk.save(cx.LEDGER,history)
        except (OSError,ValueError,KeyError) as exc:
            raise ValueError(f'{original} · 未能完成回滚，请检查此批次或重试撤销：{exc}') from original
        raise
    finally:
        for f in (incoming,new):
            if f.is_file():f.unlink()


def references(profiles,skip=None):
    """A shared file is writable only when *every* other reader of the
    transcript is in scope. Include hidden and inactive orgs in this check.
    Only index identifiers are inspected for non-participating accounts.
    """
    for p in profiles:
        if p['kind']!='claude':continue
        root=local(p['dir'],'claude-code-sessions')
        if not root.is_dir():continue
        for owner,_ in scan(root,directories=True):
            for leaf,_ in scan(owner,directories=True):
                for f,mtime in scan(leaf):
                    if f==skip:continue
                    current=pointer(f,mtime).get('cliSessionId')
                    if current and isinstance(current,str):yield current,p,f


def consumers(profiles,sid,skip=None):
    for current,p,f in references(profiles,skip):
        if current==sid:yield p,f


def other_readers(profiles,sid,skip,allowed):
    """Check the current owner, organization and exact registry file. A later
    pointer change, a different login or a new reader voids the approval."""
    found={}
    for account,file in consumers(profiles,sid,skip):
        aid=account['id']
        if aid not in allowed or aid in found or login(account)!=file.parent:
            return None
        guarded(account,file.parent)
        found[aid]=[file.parent.parent.name,file.parent.name,file.name,digest(file)]
    return found


def undo(profiles,p,batch_id):
    with locked():
        if (cx.latest(p) or {}).get('id')!=batch_id:raise ValueError('目标另有更新批次，请先撤销较新记录')
        history=cx.batches()
        batch=next(b for b in history if b['id']==batch_id)
        leaf=login(p)
        count=kept=0
        for entry in reversed(batch['claude']):
            if entry.get('undone') or entry.get('protected'):continue
            guarded(p,leaf)
            sid=entry['sid']
            if (leaf.parent.name,leaf.name)!=(entry['owner'],entry['org']):raise ValueError('目标登录已改变')
            if not re.fullmatch(r'local_[a-zA-Z0-9_-]+\.json',entry['file']):raise ValueError('备份路径异常')
            target=local(p['dir'],*leaf.relative_to(p['dir']).parts,entry['file'])
            body=transcript(p['home'],entry['cwd'],sid)
            root=cx.job_path(batch_id,sid)
            if not entry.get('undoing') and entry.get('ok') and (
                    digest(target)!=entry['pointerAfter'] or digest(body)!=entry['bodyAfter']):
                ok=False
            else:
                entry['undoing']=True
                desk.save(cx.LEDGER,history)
                ok=rollback(profiles,p,leaf,entry,root,target,body)
            if ok:
                entry['undone']=True
                count+=1
            else:
                entry['protected']=True
                kept+=1
            desk.save(cx.LEDGER,history)
        return dict(details=f'已撤回 {count} 条 Claude 记录，保留变化项 {kept} 条。')
