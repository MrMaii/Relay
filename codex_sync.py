"""Synchronize local Codex rollouts under their existing IDs using native reindexing."""
import ctypes
import hashlib
import os
import shutil
import sqlite3
from contextlib import contextmanager,closing
import json
from pathlib import Path
import subprocess as sp
import threading
import time
import uuid

import desktop as desk
import project_links as links_ui
from library import read_json, key, path_name, UUID, database, connect, catalog

BACKUPS=desk.DATA/'codex-backups'
LEDGER=BACKUPS/'history.json'


def branch_records(history):
    # Branch provenance is Relay-only display metadata. It cannot grant
    # access to an account, extend a selection, or provide a project binding.
    links={}
    for batch in history if isinstance(history,list) else []:
        if not isinstance(batch,dict):continue
        target=batch.get('target')
        if not isinstance(target,str):continue
        owner='claude' if target.startswith('cl-') else target
        entries=batch.get('claude' if owner=='claude' else 'items')
        if not isinstance(entries,list):continue
        for entry in entries:
            if not isinstance(entry,dict) or not entry.get('ok') or entry.get('undone'):continue
            link=entry.get('branch')
            if not isinstance(link,dict):continue
            sid,parent,root=entry.get('sid'),link.get('parent'),link.get('root')
            if not all(isinstance(v,str) and UUID.fullmatch(v) for v in (sid,parent)):continue
            if parent==sid or not isinstance(root,str):continue
            k=(key(owner+':'+sid),root)
            if links.setdefault(k,parent)!=parent:links[k]=None
    return links


def batches():
    return read_json(LEDGER) if LEDGER.exists() else []


@contextmanager
def server(target,exe):
    env=desk.clean_env(target)
    env['CODEX_HOME']=str(target['home'])
    env.pop('CODEX_ELECTRON_USER_DATA_PATH',None)
    with sp.Popen([str(exe),'app-server'],env=env,cwd=target['home'],stdin=sp.PIPE,stdout=sp.PIPE,
                  stderr=sp.DEVNULL,creationflags=desk.NO_WINDOW) as child:
        def rpc(method,**params):
            rid=uuid.uuid4().hex
            timer=threading.Timer(60,child.kill)
            timer.start()
            try:
                child.stdin.write((json.dumps(dict(id=rid,method=method,params=params),ensure_ascii=False)+'\n').encode())
                child.stdin.flush()
                for line in child.stdout:
                    result=json.loads(line)
                    if result.get('id')==rid:
                        if 'error' in result:
                            raise ValueError('Codex 未接受请求 · '+method)
                        return result['result']
                raise ValueError('Codex 本机服务已停止 · '+method)
            finally:
                timer.cancel()
        try:
            hello=rpc('initialize',clientInfo=dict(name='relay',title='Relay',version='14.1.0'),
                      capabilities=dict(experimentalApi=True))
            if Path(path_name(hello['codexHome']))!=target['home']:
                raise ValueError('目标账号目录不匹配，已停止。')
            child.stdin.write(b'{"method":"initialized","params":{}}\n')
            child.stdin.flush()
            yield rpc
        finally:
            child.stdin.close()
            try:
                child.wait(timeout=8)
            except sp.TimeoutExpired:
                child.kill()
                child.wait()
                raise ValueError('本机服务未正常退出，请检查同步记录。')


def require_target(p):
    if p['kind']!='codex' or p.get('hidden'):
        raise ValueError('请选择有效的 Codex 账号')
    if desk.locked(p['dir']):
        raise ValueError('请先退出目标 Codex，包括托盘。来源窗口可以保留。')
    if not p['home'].is_dir():
        raise ValueError('请先打开目标账号完成初始化。')


def existing(file):
    if file is None:return None
    if file.is_file():return file
    packed=file.with_suffix('.jsonl.zst')
    return packed if packed.is_file() else None


def safe_path(p,file,sid):
    if file is None or not UUID.fullmatch(sid):raise ValueError('缺少原始会话文件')
    base=p['home']/'sessions'
    name=file.name.removesuffix('.zst')
    if (not name.startswith('rollout-') or not name.endswith('-'+sid+'.jsonl') or
        not file.is_relative_to(base) or len(file.relative_to(base).parts)!=4 or
        not file.resolve().is_relative_to(p['home'].resolve()/'sessions') or file.is_symlink()):
        raise ValueError('会话文件位于账号目录之外')
    return file


def metadata(target):
    db=database(target['home'],'state')
    if not db:return {}
    with connect(db) as con:
        return {r['id']:dict(r) for r in con.execute('SELECT id,archived,rollout_path,name,title,updated_at_ms,project_id FROM threads')}


def signature(f):
    if not f:return '-'
    st=f.stat()
    return f'{st.st_size}:{st.st_mtime_ns}'


def in_progress(profile):
    db=database(profile['home'],'thread_history')
    if not db:return set()
    with connect(db) as con:
        columns={r[1] for r in con.execute('PRAGMA table_info(thread_turns)')}
        if not {'thread_id','status','rollout_ordinal'}<=columns:return set()
        return {row[0] for row in con.execute("""
            SELECT DISTINCT t.thread_id FROM thread_turns t
            WHERE t.status IN ('inProgress', 'in_progress')
            AND NOT EXISTS (SELECT 1 FROM thread_turns newer WHERE newer.thread_id=t.thread_id
                            AND newer.rollout_ordinal>t.rollout_ordinal)""")}


def pair_library(source,target):
    """Get current ownership even when the UI's full index is cached."""
    from library import Library
    if source['id']==target['id'] or any(p['kind']!='codex' or p.get('hidden') for p in (source,target)):
        raise ValueError('请选择两个不同的 Codex 账号')
    lib=Library([source,target],None)
    if lib.issues:raise ValueError(' · '.join(lib.issues))
    return lib


def preview(lib,source,target,only=None):
    if source['id']==target['id'] or any(p['kind']!='codex' or p.get('hidden') for p in (source,target)):
        raise ValueError('请选择两个不同的 Codex 账号')
    if source['home'].resolve()==target['home'].resolve():raise ValueError('来源和目标目录重合')
    dest=metadata(target)
    busy=in_progress(source)|in_progress(target)
    prior={}
    failed_empty={}
    for batch in batches():
        if {batch['source'],batch['target']}!={source['id'],target['id']}:continue
        for item in batch['items']:
            if not item.get('undone'):
                prior[item['sid']]=item
            elif not item.get('ok') and batch['source']==source['id']:
                failed_empty[item['sid']]=item.get('files',{}).get(source['id'])
    results=[]
    for cid,c in lib.chats.items():
        if c['account']!=source['id'] or (only is not None and cid not in only):continue
        _,file,db,sid=lib.refs[cid]
        if not UUID.fullmatch(sid):continue
        path=Path(lib.projects[c['project']]['path'])
        target_info=dest.get(sid)
        sf=df=None
        try:
            if file:sf=existing(safe_path(source,file,sid))
            if sf:safe_path(source,sf,sid)
            if target_info and not target_info['archived']:
                df=existing(safe_path(target,Path(path_name(target_info['rollout_path'])),sid))
                if df:safe_path(target,df,sid)
        except (ValueError,OSError,RuntimeError):
            results.append(dict(id=cid,stamp='',status='文件路径异常',updated=c['updated'],size=0))
            continue
        last=prior.get(sid)
        tag=signature(sf)
        other=signature(df)
        status='新增'
        group=c.get('workspace')
        tgroup=lib.chats.get(key(target['id']+':'+sid),{}).get('workspace')
        if (group=='unknown' or (tgroup and tgroup!=group) or
                (group and key(target['id']+':'+sid) in lib.unassigned)):status='项目归属冲突'
        elif sid in busy:status='任务进行中'
        elif cid in lib.empty_threads and tag==failed_empty.get(sid):
            status='上次未能导入且仍无对话轮次'
        elif not sf:status='缺原始记录'
        elif not path.is_absolute() or path.drive.startswith('\\\\') or not path.is_dir():status='项目已移动'
        elif target_info and target_info['archived']:status='目标已归档'
        elif last and not last.get('ok'):status='请检查上次同步'
        elif (target_info and not df) or (last and not target_info):status='目标已移除'
        elif df:
            if not last:status='同 ID 待校验'
            else:
                dc=lib.chats.get(key(target['id']+':'+sid),{})
                src_changed=(changed(last,source['id'],sf) or c['title']!=last['titles'][source['id']])
                dst_changed=(changed(last,target['id'],df) or dc.get('title')!=last['titles'][target['id']])
                if src_changed and dst_changed:status='双方已修改'
                elif dst_changed:status='目标更新'
                elif src_changed:status='追加进度'
                else:status='已同步'
        results.append(dict(id=cid,stamp=key((tag,other,c['title'],status,group)),status=status,
                            updated=c['updated'],size=sf.stat().st_size if sf else 0))
    return sorted(results,key=lambda r:-r['updated'])


# Read-only streaming Zstandard support for older rollouts. Use the local
# Git runtime, never look up DLLs in untrusted project directories.
class Buffer(ctypes.Structure):
    _fields_=[('data',ctypes.c_void_p),('size',ctypes.c_size_t),('pos',ctypes.c_size_t)]


def unpack(fs,out):
    dll=Path(os.environ['ProgramFiles'])/'Git/mingw64/bin/libzstd.dll'
    if not dll.is_file():raise ValueError('此会话已压缩，需要本机 Git for Windows 的 libzstd.dll。')
    z=ctypes.CDLL(str(dll))
    z.ZSTD_createDStream.restype=ctypes.c_void_p
    stream=ctypes.c_void_p(z.ZSTD_createDStream())
    if not stream:raise ValueError('无法初始化解压缩')
    try:
        remaining=z.ZSTD_initDStream(stream)
        writebuf=ctypes.create_string_buffer(256*1024)
        while chunk:=fs.read(256*1024):
            data=ctypes.create_string_buffer(chunk)
            src=Buffer(ctypes.addressof(data),len(chunk),0)
            while src.pos<src.size:
                result=Buffer(ctypes.addressof(writebuf),len(writebuf),0)
                remaining=z.ZSTD_decompressStream(stream,ctypes.byref(result),ctypes.byref(src))
                if remaining<0:raise ValueError('Codex 压缩会话损坏')
                out.write(writebuf.raw[:result.pos])
        if remaining:raise ValueError('压缩会话不完整')
    finally:
        z.ZSTD_freeDStream(stream)


def snapshot(file,stage,sid):
    initial=signature(file)
    with file.open('rb') as src,stage.open('xb') as dest:
        if file.suffix=='.zst':unpack(src,dest)
        else:shutil.copyfileobj(src,dest,1024*1024)
    if signature(file)!=initial:raise ValueError('源会话更新中，请稍后重试。')
    with stage.open('rb') as f:
        first=json.loads(f.readline(16*1024*1024))
        if first['type']!='session_meta' or first['payload']['id']!=sid:
            raise ValueError('会话标识与内容不匹配')
        f.seek(-1,2)
        if f.read()!=b'\n':raise ValueError('上次写入未完成，请稍后重试。')


def prefix(previous,new):
    with previous.open('rb') as before,new.open('rb') as after:
        while block:=before.read(1024*1024):
            if after.read(len(block))!=block:return False
        return True


def index(rpc,sid,file,title,on_resume=None,*,register=False):
    result=rpc('thread/resume',threadId=sid,path=str(file),excludeTurns=True)['thread']
    if result['id']!=sid or Path(path_name(result.get('path') or ''))!=file:
        raise ValueError('Codex 返回的原会话标识或路径不匹配。')
    # A cold resume can return an in-memory thread without a row in the
    # native index. Recording the title materializes it, even when the
    # copied rollout already carried that title. Bind only after this step.
    if title and (register or result.get('name')!=title):
        rpc('thread/name/set',threadId=sid,name=title)
    if on_resume:on_resume()
    rpc('thread/turns/list',threadId=sid,limit=1)
    listed=rpc('thread/list',includedThreadIds=[sid],limit=1)['data']
    if not listed or listed[0]['id']!=sid:raise ValueError('目标账号未列出原会话。')


def ensure_project(rpc,target,spec,batch,history):
    require_target(target)
    found=[pid for pid,v in catalog(target['home']).items() if v['id']==spec['id']]
    if len(found)>1:raise ValueError('多个项目对应相同名称和目录，请先区分项目')
    if found:
        links_ui.publish(target['home'],found[0],spec,batch,lambda:desk.save(LEDGER,history))
        return found[0]
    for path in spec['roots']:
        root=Path(path)
        if not root.is_absolute() or root.drive.startswith('\\\\') or not root.is_dir():
            raise ValueError('项目根目录不可用 · '+path)
    metadata={'relayOrigin':spec['origin']} if spec['origin'] else {}
    pid=rpc('project/create',name=spec['name'],roots=[dict(path=p) for p in spec['roots']],
            idempotencyKey=str(uuid.uuid4()),metadata=metadata)['project']['id']
    batch.setdefault('created',[]).append(dict(pid=pid,group=spec['id'],metadata=metadata))
    desk.save(LEDGER,history)
    saved=rpc('project/read',projectId=pid)['project']
    if saved['name']!=spec['name'] or [Path(path_name(p['path'])) for p in saved['roots']]!=[Path(p) for p in spec['roots']]:
        raise ValueError('项目名称或目录回读不一致')
    links_ui.publish(target['home'],pid,spec,batch,lambda:desk.save(LEDGER,history))
    return pid


def set_project(rpc,target,sid,pid):
    require_target(target)
    current=metadata(target).get(sid)
    if not current or current['archived'] or current['project_id'] not in (None,pid):
        raise ValueError('目标会话归属已变化，保留原状。')
    if current['project_id']!=pid:
        rpc('thread/metadata/update',threadId=sid,projectId=pid)
    rows=rpc('thread/list',projectId=pid,includedThreadIds=[sid],limit=1)['data']
    if not rows or rows[0]['id']!=sid or rows[0].get('projectId')!=pid:
        raise ValueError('未能从目标项目回读原会话。')


def pending(batch):
    return any(not item.get('undone') and not item.get('protected')
               for section in ('items','links','created','published','claude') for item in batch.get(section,[]))


def latest(target):
    return next((b for b in reversed(batches()) if b['target']==target['id'] and
                 pending(b)),None)


def checksum(file):
    with file.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def changed(entry,account,file):
    # Opening a cold thread expands .zst into .jsonl. A new timestamp or
    # container alone is not a new conversation branch.
    if signature(file)==entry['files'][account]:return False
    return plain_checksum(file)!=entry['hashes'][account]


def plain_checksum(file):
    if file.suffix=='.zst':
        class Hash:
            def __init__(self):self.h=hashlib.sha256()
            def write(self,block):self.h.update(block)
        buf=Hash()
        with file.open('rb') as source:unpack(source,buf)
        digest=buf.h.hexdigest()
    else:digest=checksum(file)
    return digest


def job_path(batch,sid):
    if not UUID.fullmatch(batch) or not UUID.fullmatch(sid):raise ValueError('批次或会话编号错误')
    root=BACKUPS/batch/sid
    if not root.resolve().is_relative_to(BACKUPS.resolve()):raise ValueError('备份路径异常')
    return root
ALLOWED=('新增','追加进度','同 ID 待校验')


# The native paginated projection is append-only. Restoring a shorter rollout
# must restore exactly this ID's old projection, or the removed turns reappear.
PAGES=('thread_items','thread_turns','thread_history_projection_state','thread_realtime_items')
FIELDS='name,title,first_user_message,preview,updated_at,updated_at_ms,recency_at,recency_at_ms,tokens_used'


def backup_pages(target,sid,root):
    db=database(target['home'],'thread_history')
    state=database(target['home'],'state')
    if not state:raise ValueError('目标会话索引未初始化。')
    path=root/'previous.sqlite'
    with closing(sqlite3.connect(path,uri=True)) as con:
        if db:con.execute("ATTACH DATABASE ? AS src",(db.as_uri()+'?mode=ro',))
        con.execute("ATTACH DATABASE ? AS meta",(state.as_uri()+'?mode=ro',))
        with con:
            if db:
                for table in PAGES:
                    con.execute(f'CREATE TABLE {table} AS SELECT * FROM src.{table} WHERE thread_id=?',(sid,))
            else:
                # A legacy rollout can be read entirely from the file. Never
                # use that fallback if a paginated index may be missing.
                mode=con.execute('SELECT history_mode FROM meta.threads WHERE id=?',(sid,)).fetchone()
                if mode!=('legacy',):raise ValueError('目标分页索引未初始化。')
                con.execute('CREATE TABLE legacy_without_pages(thread_id TEXT PRIMARY KEY)')
                con.execute('INSERT INTO legacy_without_pages VALUES(?)',(sid,))
            con.execute(f'CREATE TABLE saved AS SELECT {FIELDS} FROM meta.threads WHERE id=?',(sid,))
    return checksum(path)


def restore_pages(target,entry,root,file):
    sid=entry['sid']
    backup=root/'previous.sqlite'
    previous=root/'previous.jsonl'
    if checksum(backup)!=entry['pagesHash'] or checksum(previous)!=entry['backupHash']:
        raise ValueError('同步备份校验失败，请检查备份目录。')
    db=database(target['home'],'thread_history')
    state=database(target['home'],'state')
    if not state:raise ValueError('找不到目标会话索引，已停止撤销。')
    stage=root/'restore.tmp'
    saved=root/'before-undo.jsonl'
    shutil.copyfile(previous,stage)
    # The preceding batch still validates size, mtime, digest, project
    # and database stamp. Restore the original time on the staged copy,
    # never weaken those checks on subsequent undos.
    if 'priorMtimeNs' in entry:
        os.utime(stage,ns=(stage.stat().st_atime_ns,entry['priorMtimeNs']))
    require_target(target)
    with closing(sqlite3.connect(state.as_uri()+'?mode=rw',uri=True,timeout=3)) as con:
        if db:con.execute("ATTACH DATABASE ? AS pages",(db.as_uri()+'?mode=rw',))
        con.execute("ATTACH DATABASE ? AS old",(backup.as_uri()+'?mode=ro&immutable=1',))
        con.execute('BEGIN IMMEDIATE')
        with con:
            current=con.execute('SELECT updated_at_ms,archived FROM threads WHERE id=?',(sid,)).fetchone()
            if not current or current[1] or current[0]!=entry['savedAt']:
                raise ValueError('目标会话已变化，停止撤销。')
            legacy=con.execute("SELECT 1 FROM old.sqlite_master WHERE type='table' AND name='legacy_without_pages'").fetchone()
            if legacy:
                mode=con.execute('SELECT history_mode FROM main.threads WHERE id=?',(sid,)).fetchone()
                recorded=con.execute('SELECT thread_id FROM old.legacy_without_pages').fetchall()
                if mode!=('legacy',) or recorded!=[(sid,)] or (db and any(
                    con.execute(f'SELECT 1 FROM pages.{table} WHERE thread_id=? LIMIT 1',(sid,)).fetchone()
                    for table in PAGES)):
                    raise ValueError('目标会话已切换到分页索引，停止撤销。')
            elif not db:raise ValueError('目标分页索引缺失，停止撤销。')
            for table in (() if legacy else PAGES):
                fields=lambda name:[f[1] for f in con.execute(f'PRAGMA {name}.table_info({table})')]
                if fields('pages')!=fields('old'):
                    raise ValueError('分页格式已经改变，无法自动恢复。')
                con.execute(f'DELETE FROM pages.{table} WHERE thread_id=?',(sid,))
                con.execute(f'INSERT INTO pages.{table} SELECT * FROM old.{table} WHERE thread_id=?',(sid,))
            con.execute(f'UPDATE main.threads SET ({FIELDS})=(SELECT {FIELDS} FROM old.saved) WHERE id=?',(sid,))
            if checksum(file)!=entry['digest']:raise ValueError('目标会话已变化，停止撤销。')
            shutil.copyfile(file,saved)
            os.replace(stage,file)
            try:con.commit()
            except sqlite3.Error:
                os.replace(saved,file)
                raise


def recovery_entries(history,source,target):
    # Only the last operation on an ID can prove who archived this copy.
    found={}
    for batch in history:
        if batch['target']!=target['id']:continue
        for e in batch['items']:
            sid=e['sid']
            found.pop(sid,None)
            if (batch['source']==source['id'] and e.get('undone') and e.get('ok') and not e['existing']
                    and not e.get('protected') and e.get('archivedByRelay')):
                found[sid]=e
        for e in batch.get('links',[]):found.pop(e['sid'],None)
    return found


def archived_file(target,row,entry):
    if not row or not row['archived']:raise ValueError('目标归档状态已变化')
    original=safe_path(target,target['home']/entry['relative'],entry['sid'])
    archive=target['home']/'archived_sessions'/original.name
    if (not archive.is_file() or archive.is_symlink() or
        archive.resolve().parent!=target['home'].resolve()/'archived_sessions' or
        Path(path_name(row['rollout_path']))!=archive):
        raise ValueError('归档文件已移动或不在原账号目录')
    return archive,original


def can_recover(source,target,sid,entry,row,source_file,fields):
    if not entry or not row or not row['archived'] or not source_file:return False
    proof=entry['archivedByRelay']
    if (row['updated_at_ms']!=proof['updated'] or row['project_id']!=proof['project'] or
        sid in fields[links_ui.ASSIGN] or sid in fields[links_ui.LOOSE] or
        fields[links_ui.HOSTS].get(sid,'local')!='local'):
        return False
    archive,original=archived_file(target,row,entry)
    if original.exists() or existing(original) or signature(archive)!=proof['file']:return False
    if any((target['home']/'sessions').glob('*/*/*/rollout-*-'+sid+'.jsonl*')):return False
    source_file=safe_path(source,source_file,sid)
    if source_file.suffix=='.zst':
        if changed(entry,source['id'],source_file):return False
    elif checksum(source_file)!=entry['hashes'][source['id']]:return False
    return checksum(archive)==entry['digest']


def apply(lib,source,target,selection,batch_id,*,seeds=(),links=(),recoveries=(),run=None,guard=None):
    require_target(target)
    if not UUID.fullmatch(batch_id) or not 1<=len(selection)+len(seeds)+len(links)+len(recoveries)<=8:
        raise ValueError('无效批次')
    plan={r['id']:r for r in preview(lib,source,target,selection)} if selection else {}
    specs=lib.catalogs.get(source['id'],{})
    requested={}
    for cid in selection:
        pid=lib.members.get(cid)
        if pid:
            if pid not in specs:raise ValueError('项目已变化，请重新预览')
            requested[cid]=specs[pid]
    exe=desk.codex_exe(cli=True)
    history=batches()
    inherited=branch_records(history)
    def remember_branch(entry,cid):
        # Relay's lineage is not part of the native rollout. Keep it with
        # this verified transfer even if the earlier transfer is later undone.
        sid=entry['sid']
        root=lib.chats[cid]['project']
        if branch:=source.get('_relayForks',{}).get(sid):entry['branch']=branch
        elif parent:=inherited.get((cid,root)):entry['branch']=dict(parent=parent,root=root)
    batch=next((b for b in history if b['id']==batch_id),None)
    if batch is None:
        batch=dict(id=batch_id,source=source['id'],target=target['id'],time=int(time.time()),items=[],run=run)
        history.append(batch)
    if batch['source']!=source['id'] or batch['target']!=target['id'] or batch!=history[-1]:
        raise ValueError('本批次账号发生变化，请重新预览。')
    failed=[]
    prepared=[]
    dest=metadata(target)
    extras=0
    if selection or seeds or links or recoveries:
        require_target(target)
        with server(target,exe) as rpc:
            cache={}
            rejected={}
            def destination(spec):
                if spec['id'] in rejected:raise ValueError(rejected[spec['id']])
                if spec['id'] not in cache:
                    try:cache[spec['id']]=ensure_project(rpc,target,spec,batch,history)
                    except (OSError,ValueError,KeyError) as exc:
                        rejected[spec['id']]=str(exc)
                        raise
                return cache[spec['id']]
            def assign(sid,pid,spec):
                set_project(rpc,target,sid,pid)
                require_target(target)
                links_ui.publish(target['home'],pid,spec,batch,lambda:desk.save(LEDGER,history),sid)
            for spec in seeds:
                try:
                    destination(spec)
                    extras+=1
                except (OSError,ValueError,KeyError) as e:failed.append([spec['id'],str(e)])
            for sid,spec,tag in links:
                try:
                    row=dest.get(sid)
                    if not row or row['archived'] or row['updated_at_ms']!=tag:
                        raise ValueError('目标已变化，未调整项目归属')
                    pid=destination(spec)
                    if row['project_id'] not in (None,pid):raise ValueError('目标会话归属已变更')
                    link=dict(sid=sid,pid=pid,beforeProject=row['project_id'],ok=False)
                    batch.setdefault('links',[]).append(link)
                    desk.save(LEDGER,history)
                    assign(sid,pid,spec)
                    link.update(ok=True,savedAt=metadata(target)[sid]['updated_at_ms'])
                    extras+=1
                except (OSError,ValueError,KeyError) as e:failed.append([sid,str(e)])
            for cid,tag in selection.items():
                meta=plan.get(cid)
                if not meta or meta['stamp']!=tag or meta['status'] not in ALLOWED:
                    failed.append([cid,'会话已更新、已同步或存在冲突，请重新预览。'])
                    continue
                _,sf,_,sid=lib.refs[cid]
                root=job_path(batch_id,sid)
                temp=root/'incoming.tmp'
                old=dest.get(sid)
                if root.exists():
                    failed.append([cid,'本批次已处理过该会话。'])
                    continue
                try:
                    src=safe_path(source,existing(sf),sid)
                    prior=existing(safe_path(target,Path(path_name(old['rollout_path'])),sid)) if old else None
                    if old and not prior:raise ValueError('目标会话已变化，请重新预览。')
                    if key((signature(src),signature(prior),lib.chats[cid]['title'],meta['status'],lib.chats[cid].get('workspace')))!=tag:
                        raise ValueError('文件已变化，请重新预览。')
                    root.mkdir(parents=True)
                    src_tag=signature(src)
                    snapshot(src,temp,sid)
                    if not old:
                        df=target['home']/src.relative_to(source['home'])
                        if df.suffix=='.zst':df=df.with_suffix('')
                        if any((target['home']/'sessions').glob('*/*/*/rollout-*-'+sid+'.jsonl*')):
                            raise ValueError('目标已有同 ID 的未登记记录，未覆盖。')
                    else:
                        prior=safe_path(target,prior,sid)
                        prior_tag=signature(prior)
                        snapshot(prior,root/'previous.jsonl',sid)
                        if not prefix(root/'previous.jsonl',temp):
                            raise ValueError('两边的会话已分叉或目标有新内容，已保护两边记录。')
                        df=prior if prior.suffix=='.jsonl' else prior.with_suffix('')
                        if df!=prior and df.exists():raise ValueError('目标同时存在压缩和未压缩记录。')
                    safe_path(target,df,sid)
                    df.parent.mkdir(exist_ok=True,parents=True)
                    require_target(target)
                    if signature(src)!=src_tag:raise ValueError('来源已变化，请重新预览。')
                    if prior and signature(prior)!=prior_tag:raise ValueError('目标已变化，已取消。')
                    entry={'sid':sid,'from':cid,'relative':str(df.relative_to(target['home'])),
                           'existing':bool(prior),'oldTitle':(old or {}).get('name') or (old or {}).get('title'),
                           'files':{source['id']:src_tag,target['id']:''},
                           'titles':{source['id']:lib.chats[cid]['title'],target['id']:''},
                           'digest':checksum(temp),'ok':False}
                    entry['hashes']={source['id']:entry['digest'],target['id']:entry['digest']}
                    if extension:=source.get('extensions',{}).get(sid):entry['extension']=extension
                    remember_branch(entry,cid)
                    if prior:
                        if prior==df:entry['priorMtimeNs']=prior.stat().st_mtime_ns
                        entry['backupHash']=checksum(root/'previous.jsonl')
                        entry['pagesHash']=backup_pages(target,sid,root)
                    require_target(target)
                    if prior and signature(prior)!=prior_tag:raise ValueError('备份期间目标已变化。')
                    # A missing or conflicting project must fail before the rollout
                    # is visible to Codex, including when a previous chunk failed.
                    if spec:=requested.get(cid):
                        pid=destination(spec)
                        entry.update(project=pid,beforeProject=(old or {}).get('project_id'))
                        if entry['beforeProject'] not in (None,pid):
                            raise ValueError('目标已有不同的项目归属')
                        require_target(target)
                        if signature(src)!=src_tag or (prior and signature(prior)!=prior_tag):
                            raise ValueError('会话已变化，请重新预览')
                    if guard:guard(cid)
                    batch['items'].append(entry)
                    desk.save(LEDGER,history)
                    if prior and prior!=df:
                        prior.rename(root/'prior.jsonl.zst')
                        try:temp.rename(df)
                        except Exception:
                            (root/'prior.jsonl.zst').rename(prior)
                            raise
                    elif prior:os.replace(temp,df)
                    else:temp.rename(df)
                    prepared.append((entry,df))
                except (OSError,KeyError,ValueError,TypeError) as e:
                    failed.append([cid,str(e)])
                finally:
                    if temp.exists():temp.unlink()
            for entry,file in prepared:
                try:
                    require_target(target)
                    spec=requested.get(entry['from'])
                    index(rpc,entry['sid'],file,entry['titles'][source['id']],
                          (lambda:assign(entry['sid'],entry['project'],spec)) if spec else None,
                          register=not entry['existing'])
                    if not spec and not entry['existing']:
                        require_target(target)
                        links_ui.independent(target['home'],entry['sid'],batch,lambda:desk.save(LEDGER,history))
                    entry['ok']=True
                except (ValueError,OSError,KeyError) as e:
                    failed.append([entry['from'],str(e)])
            if recoveries:
                # Never copy over an archive. Ask the native client to restore
                # the exact, unchanged copy for which Relay owns a receipt.
                eligible=recovery_entries(history,source,target)
                for sid,spec,tag in recoveries:
                    cid=key(source['id']+':'+sid)
                    try:
                        require_target(target)
                        old=eligible.get(sid)
                        row=metadata(target).get(sid)
                        file=existing(lib.refs[cid][1])
                        if (sid in in_progress(source) or sid in in_progress(target) or signature(file)!=tag or
                            not can_recover(source,target,sid,old,row,file,links_ui.read(target['home']))):
                            raise ValueError('归档或来源已变化，未恢复')
                        archive,original=archived_file(target,row,old)
                        pid=destination(spec)
                        if row['project_id'] not in (None,pid):raise ValueError('归档已有其他项目归属')
                        entry=dict(sid=sid,**{'from':cid},relative=old['relative'],existing=False,
                                   recovered=True,ok=False,project=pid,beforeProject=row['project_id'],
                                   files={source['id']:tag,target['id']:''},digest=old['digest'],
                                   hashes=dict(old['hashes']),titles={source['id']:lib.chats[cid]['title'],target['id']:''})
                        remember_branch(entry,cid)
                        require_target(target)
                        if (signature(archive)!=old['archivedByRelay']['file'] or signature(file)!=tag or existing(original)):
                            raise ValueError('恢复前记录发生变化')
                        if guard:guard(cid)
                        batch['items'].append(entry)
                        desk.save(LEDGER,history)
                        saved=rpc('thread/unarchive',threadId=sid)['thread']
                        now=metadata(target).get(sid)
                        if (saved['id']!=sid or not now or now['archived'] or
                                Path(path_name(now['rollout_path']))!=original or checksum(original)!=entry['digest']):
                            raise ValueError('恢复后原记录核对失败，请检查目标账号')
                        prepared.append((entry,original))
                        assign(sid,pid,spec)
                        rpc('thread/turns/list',threadId=sid,limit=1)
                        entry['ok']=True
                    except (OSError,KeyError,ValueError,TypeError) as e:
                        failed.append([cid,str(e)])
        after=metadata(target)
        for entry,file in prepared:
            saved=after.get(entry['sid'],{})
            entry['files'][target['id']]=signature(file)
            entry['titles'][target['id']]=' '.join((saved.get('name') or saved.get('title') or '').split())[:180]
            entry['savedAt']=saved.get('updated_at_ms')
            if file.is_file():
                entry['digest']=checksum(file)
                entry['hashes'][target['id']]=entry['digest']
        desk.save(LEDGER,history)
    return dict(done=sum(e['ok'] and not e.get('recovered') for e,_ in prepared),
                restored=sum(e['ok'] for e,_ in prepared if e.get('recovered')),extras=extras,failed=failed)


def undo(target,batch_id):
    require_target(target)
    if (latest(target) or {}).get('id')!=batch_id:
        raise ValueError('撤销批次已变化，请重新确认。')
    history=batches()
    batch=next(b for b in history if b['id']==batch_id)
    dest=metadata(target)
    kept=archived=restored=detached=removed=0
    newly_archived=[]
    with server(target,desk.codex_exe(cli=True)) as rpc:
        for link in batch.get('links',[]):
            if link.get('undone') or link.get('protected'):continue
            row=dest.get(link['sid'])
            require_target(target)
            if (link.get('ok') and row and not row['archived'] and row['project_id']==link['pid']
                    and row['updated_at_ms']==link['savedAt']):
                if not link.get('beforeProject'):
                    rpc('thread/metadata/update',threadId=link['sid'],projectId='')
                link['undone']=True
                detached+=1
            else:
                link['protected']=True
                kept+=1
            desk.save(LEDGER,history)
        for entry in batch['items']:
            if entry.get('undone') or entry.get('protected'):continue
            require_target(target)
            sid=entry['sid']
            row=dest.get(sid)
            root=job_path(batch_id,sid)
            file=safe_path(target,target['home']/entry['relative'],sid)
            unchanged=(file.is_file() and signature(file)==entry['files'][target['id']]
                       and checksum(file)==entry.get('digest') and not (row or {}).get('archived')
                       and (row or {}).get('updated_at_ms')==entry.get('savedAt')
                       and (row or {}).get('project_id')==entry.get('project'))
            if not unchanged:
                entry['protected']=True
                kept+=1
            elif entry['existing']:
                restore_pages(target,entry,root,file)
                if entry.get('project') and not entry.get('beforeProject'):
                    rpc('thread/metadata/update',threadId=sid,projectId='')
                restored+=1
                entry['undone']=True
            else:
                if row:
                    rpc('thread/archive',threadId=sid)
                    newly_archived.append(entry)
                else:file.rename(root/'unindexed.jsonl')
                archived+=1
                entry['undone']=True
            desk.save(LEDGER,history)
        for item in batch.get('created',[]):
            if item.get('undone') or item.get('protected'):continue
            require_target(target)
            pid=item['pid']
            spec=catalog(target['home']).get(pid)
            # Preserve any unrelated membership, including an archived thread.
            ours={row['sid'] for b in history if b['target']==target['id'] and
                  (b['id']==batch_id or (batch.get('run') and b.get('run')==batch['run']))
                  for row in b['items'] if row.get('undone') and not row['existing']}
            occupied=any(r['project_id']==pid and (not r['archived'] or r['id'] not in ours)
                         for r in metadata(target).values())
            if (not occupied and spec and spec['id']==item['group'] and
                rpc('project/read',projectId=pid)['project']['metadata']==item.get('metadata',{})):
                rpc('project/delete',projectId=pid)
                item['undone']=True
                removed+=1
            else:
                item['protected']=True
                kept+=1
            desk.save(LEDGER,history)
    require_target(target)
    links_ui.unpublish(target['home'],batch)
    repaired=''
    if batch.get('published'):
        desk.save(LEDGER,history)
        count=sum(bool(p.get('undone')) for p in batch['published'])
        kept+=sum(bool(p.get('protected')) for p in batch['published'])
        repaired=f'撤回侧栏登记 {count} 个，'
    if newly_archived:
        rows=metadata(target)
        for entry in newly_archived:
            try:
                row=rows.get(entry['sid'])
                file,_=archived_file(target,row,entry)
                if checksum(file)==entry['digest']:
                    entry['archivedByRelay']=dict(updated=row['updated_at_ms'],file=signature(file),project=row['project_id'])
            except (KeyError,OSError,ValueError):continue
        desk.save(LEDGER,history)
    return dict(details=f'归档新增 {archived} 条，恢复进度 {restored} 条，撤回归属 {detached} 条，移除新增空项目 {removed} 个，{repaired}保留变化项 {kept} 个。')


def launch_sync(profiles,target):
    """Only already-linked local threads can receive an opt-in prelaunch update."""
    if desk.locked(target['dir']) or not target['home'].is_dir():return []
    logs=[]
    pairs=desk.settings().get('codexAuto',{})
    for source in profiles:
        if (source['kind']!='codex' or source.get('hidden') or
                source['id'] not in pairs.get(target['id'],[])):continue
        lib=pair_library(source,target)
        plan=preview(lib,source,target)
        todo=[r for r in plan if r['status']=='追加进度']
        clashes=sum(1 for r in plan if r['status']=='双方已修改')
        done=0
        batch=str(uuid.uuid4())
        for i in range(0,len(todo),6):
            if i:lib=pair_library(source,target)
            selected={r['id']:r['stamp'] for r in todo[i:i+6]}
            result=apply(lib,source,target,selected,batch)
            done+=result['done']
        new_projects={lib.chats[row['id']]['workspace'] for row in plan
                      if row['status']=='新增' and lib.chats[row['id']].get('workspace')}
        if todo or clashes or new_projects:
            status=f"启动前同步 · {source['label']} → {target['label']} · 已更新 {done} 条，跳过 {len(todo)-done+clashes} 条"
            if new_projects:status+=f"。{len(new_projects)} 个项目有未导入的会话，请点「按项目同步」"
            logs.append(status)
    return logs


def verify_projects(target,expected,groups):
    """Check a fresh Codex server and the desktop's explicit links, never infer from cwd."""
    require_target(target)
    home=target['home']
    native=catalog(home)
    desktop=(home/links_ui.DB).is_file()
    fields=links_ui.read(home)
    aliases=links_ui.match_local(home,fields,native)
    meta=metadata(target)
    report=[]
    with server(target,desk.codex_exe(cli=True)) as rpc:
        for gid,members in expected.items():
            require_target(target)
            line=dict(account=target['label'],target=target['id'],name=groups[gid]['name'],expected=len(members),
                      verified=0,desktop=desktop,ok=False)
            report.append(line)
            ids=[pid for pid,spec in native.items() if spec['id']==gid]
            if len(ids)!=1:continue
            pid=ids[0]
            saved=rpc('project/read',projectId=pid)['project']
            if saved['id']!=pid or saved['name']!=line['name']:continue
            local=[k for k,v in aliases.items() if v==pid]
            if desktop and (len(local)!=1 or local[0] not in fields[links_ui.ORDER]):continue
            # Restrict queries to the approved IDs. Never rely on the first page of a project.
            wanted=sorted(members)
            for i in range(0,len(wanted),16):
                chunk=wanted[i:i+16]
                rows=rpc('thread/list',projectId=pid,includedThreadIds=chunk,limit=len(chunk))['data']
                found={v['id'] for v in rows if v.get('projectId')==pid}
                for sid in chunk:
                    row=meta.get(sid)
                    if sid not in found or not row or row['archived'] or row['project_id']!=pid:continue
                    if desktop:
                        assignment=fields[links_ui.ASSIGN].get(sid,{})
                        if (assignment.get('projectKind')!='local' or assignment.get('projectId')!=local[0]
                            or fields[links_ui.HOSTS].get(sid,'local')!='local'
                            or sid in fields[links_ui.LOOSE]):continue
                    line['verified']+=1
            line['ok']=line['verified']==line['expected']
    return report
