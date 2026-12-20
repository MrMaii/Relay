"""Plan mixed account routes from an immutable selection. Never launch a model."""
from collections import defaultdict
from datetime import datetime,timezone
from pathlib import Path
import hashlib
import re
import tempfile
import time
import uuid

import claude_index as cl
import codex_sync as cx
import desktop as desk
import exchange_text as text
from library import Library, UUID, key, path_name, read_json, lineage


def display_branches(lib):
    # The native link always wins. A missing, archived, differently grouped
    # or conflicting parent is not a reason to import or relabel anything.
    if not lib.chats or not cx.LEDGER.exists():return
    try:links=cx.branch_records(cx.batches())
    except (OSError,ValueError):return
    for (cid,root),sid in links.items():
        row=lib.chats.get(cid)
        if not sid or not row or row.get('parent') or row['project']!=root:continue
        pid=key(row['account']+':'+sid)
        parent=lib.chats.get(pid)
        if not parent or parent['project']!=root or parent.get('workspace')!=row.get('workspace'):continue
        seen={cid}
        cursor=pid
        while cursor and cursor not in seen:
            seen.add(cursor)
            cursor=lib.chats.get(cursor,{}).get('parent')
        if not cursor:row['parent']=pid


def branch_for(job,kind):
    sid=job['sid']
    parent=job.get('nativeFork')
    if not parent:
        f=job['body']
        parent=lineage(f,kind,sid,f.stat().st_mtime_ns) or job.get('linkedFork')
    if parent and parent!=sid and UUID.fullmatch(parent):
        return dict(root=key(path_name(job['cwd'])),parent=parent)


def select(items,req):
    src,dst=req.get('source'),req.get('target')
    include=req.get('includeHidden') is True and not src and not dst
    visible=[p for p in items if include or not p.get('hidden')]
    if src or dst:
        if 'members' in req or not src or not dst or src==dst:raise ValueError('请选择不同的来源和目标')
        ids=[src,dst]
    elif 'members' in req:ids=req['members']
    else:return [p for p in visible if p['kind']=='codex']
    if (not isinstance(ids,list) or len(ids)<2 or not all(isinstance(v,str) for v in ids)
            or len(set(ids))!=len(ids)):
        raise ValueError('请至少选择两个不同账号')
    pool=[p for p in visible if p['id'] in ids]
    if len(pool)!=len(ids) or len({p['dir'].resolve() for p in pool})!=len(pool):
        raise ValueError('账号已隐藏、移除或目录重合，请重新选择')
    return pool


def label(p):
    return ('Claude' if p['kind']=='claude' else 'Codex')+' · '+p['label']


def check_folder(cwd):
    d=Path(cwd)
    if '..' in d.parts or not d.is_absolute() or d.drive.startswith('\\\\') or not d.is_dir():
        raise ValueError('本机项目目录不可用')


def read_body(file,kind,sid,fallback):
    tag=cx.signature(file)
    if file.suffix=='.zst':
        with tempfile.TemporaryDirectory(dir=desk.DATA) as tmp:
            out=Path(tmp)/'source.jsonl'
            cx.snapshot(file,out,sid)
            values=text.read(out,kind,sid,fallback)[0]
    else:values=text.read(file,kind,sid,fallback)[0]
    if cx.signature(file)!=tag:raise ValueError('会话仍在更新')
    return values


def same_group(cwd,known):
    folder=Path(cwd)
    # Claude stores a working directory, which can be a package or subfolder
    # inside a Codex project. Respect the most specific unique project root.
    hits=[(len(root.parts),s) for s in known for r in s['roots']
          if (root:=Path(r)).is_absolute() and folder.is_relative_to(root)]
    depth=max((n for n,_ in hits),default=0)
    candidates={s['id']:s for n,s in hits if n==depth}
    if len(candidates)>1:raise ValueError('此目录对应多个项目，无法自动决定归属')
    if candidates:return next(iter(candidates.values()))
    name=Path(cwd).name or cwd
    return dict(id=key(('project',name,[cwd],None)),name=name,roots=[cwd],origin=None)


def stage_path(stage,sid,rows):
    when=datetime.fromisoformat(rows[0][2])
    output=stage['home']/'sessions'/when.strftime('%Y/%m/%d')/('rollout-'+when.strftime('%Y-%m-%dT%H-%M-%S')+'-'+sid+'.jsonl')
    output.parent.mkdir(parents=True,exist_ok=True)
    return when,output


def recoverable_codex(a,b,job,entry,row):
    # Reconstruct the *exact* synthetic source used by the native import. Its
    # digest and the untouched native archive must both match the receipt.
    if not entry or not row['archived']:return False
    sid=job['sid']
    with tempfile.TemporaryDirectory(dir=desk.DATA) as temp:
        stage=dict(a,kind='codex',home=Path(temp))
        rows=read_body(job['body'],'claude',sid,job['fallback'])
        _,output=stage_path(stage,sid,rows)
        text.codex(output,sid,job['cwd'],rows)
        return cx.can_recover(stage,b,sid,entry,row,output,cx.links_ui.read(b['home']))


class Exchange:
    def __init__(self,plan,profiles,pool):
        self.plan=plan
        self.profiles=profiles
        self.leaves={}
        self.index={}
        self.cxlist=[p['id'] for p in pool if p['kind']=='codex']
        self.cllist=[p['id'] for p in pool if p['kind']=='claude']
        self.known=[spec for specs in plan.lib.catalogs.values() for spec in specs.values()]
        self.seen={}
        self.linked=set()
        self.prior={}
        self.sources=defaultdict(dict)
        self.busy=set()
        self.destinations={}
        self.referenced=None
        self.db={}
        history=cx.batches()
        self.branches=cx.branch_records(history)
        self.eligible={}
        if plan.dest in self.cxlist and plan.origin in self.cllist:
            self.eligible=cx.recovery_entries(history,{'id':plan.origin},
                                               plan.accounts[plan.dest])
        for batch in history:
            if batch['source'].startswith('cl-'):
                self.linked.update(e['sid'] for e in batch.get('items',()) if e.get('ok') and not e.get('undone'))
            for entry in batch.get('claude',[]):
                if entry.get('ok') or entry.get('protected'):
                    self.prior[batch['target'],entry['sid']]=dict(entry,src=batch['source'],batch=batch['id'])
                if entry.get('ok') and entry.get('project') and not entry.get('undone'):
                    self.seen[entry['sid']]=entry['project']
                    self.linked.add(entry['sid'])
        state=desk.OLD/'sync-state.json'
        self.removed=read_json(state) if state.exists() else {}
        for profile in pool:
            aid=profile['id']
            if profile['kind']=='codex':
                self.db[aid]=cx.metadata(profile)
                self.busy.update(cx.in_progress(profile))
                continue
            plan.accounts[aid]=dict(profile,hidden=False)
            plan.desktop[aid]=None
            leaf=cl.login(profile)
            self.leaves[aid]=leaf
            if leaf:
                self.index[aid]=cl.records(profile,leaf)
                for sid,obj in self.index[aid].items():
                    if obj and not obj['archived'] and obj['body'].is_file():
                        self.sources[sid][aid]=obj
                    elif not obj or not obj.get('archived'):
                        plan.warnings.append(label(profile)+' · '+sid[:8]+' 缺少本地正文或归属冲突')
            else:plan.unavailable[aid]='请登录并先建立一个 Code 会话'
        if plan.lib.issues:return
        for aid,p in plan.accounts.items():
            if plan.dest and aid!=plan.dest:continue
            if aid in plan.unavailable:continue
            if not p['home'].is_dir():plan.unavailable[aid]='尚未初始化'
            elif desk.locked(p['dir']):
                plan.unavailable[aid]='运行中，只可预览' if plan.dest else '运行中，只作来源'
                if plan.dest:plan.preview_only=True
            elif aid in self.cxlist and not plan.desktop[aid] and plan.dest:
                plan.unavailable[aid]='请先初始化 Codex 桌面项目索引'
                plan.preview_only=True
        if plan.dest and plan.dest in plan.unavailable:plan.preview_only=True
        for cid,c in plan.lib.chats.items():
            _,file,_,sid=plan.lib.refs[cid]
            if not UUID.fullmatch(sid):continue
            aid=c['account']
            cwd=plan.lib.projects[c['project']]['path']
            self.sources[sid][aid]=dict(sid=sid,cwd=cwd,title=c['title'],created=c['created']*1000,
                updated=c['updated']*1000,body=file,workspace=c.get('workspace'),cid=cid)
        self.inspect()
        # The plan retains only metadata for confirmed transfers.
        del self.sources,self.index,self.db,self.prior,self.known,self.linked,self.eligible,self.referenced,self.branches

    def spec(self,aid,row):
        plan=self.plan
        cwd=row['cwd']
        if aid in self.cxlist:
            gid=row.get('workspace')
            if gid:
                match=next((s for s in self.known if s['id']==gid),None)
                if not match:raise ValueError('缺少明确的 Codex 项目归属')
                return match
            return dict(id=key(cwd),name=Path(cwd).name or cwd,roots=[cwd],origin=None,unassigned=True)
        original=self.seen.get(row['sid'])
        if original and not original.get('unassigned'):return original
        return same_group(cwd,self.known)

    def compare(self,sid,leader,source,rows):
        """Compare only already-linked cross-platform histories. Preserve a
        genuine divergence instead of propagating one side into new accounts."""
        if sid not in self.linked:raise ValueError('缺少跨平台来源记录，保留双方')
        left,right=rows[leader],rows[source]
        if Path(left['cwd'])!=Path(right['cwd']):raise ValueError('会话目录冲突')
        file=cx.safe_path(self.plan.accounts[source],cx.existing(right['body']),sid)
        visible=self.read(left['body'],'claude',sid)
        native=self.read(file,'codex',sid)
        if text.difference(visible,native):return 'claude'
        if text.difference(native,visible):return 'codex'
        return 'same'

    def read(self,file,kind,sid):
        # Keep just one conversation in memory during comparison, irrespective
        # of how many selected accounts refer to the same shared file.
        tag=cx.signature(file)
        if file not in self.cache:
            self.cache[file]=(tag,read_body(file,kind,sid,'1970-01-01T00:00:00.000Z'))
        initial,value=self.cache[file]
        if tag!=initial:raise ValueError('会话正在变化，请重试')
        return value

    def inspect(self):
        plan=self.plan
        native={(to,plan.copy_ids[data[0]]):(src,gid) for (to,src),tasks in plan.jobs.items()
                for gid,op,data in tasks if op=='copy'}
        replace=set()
        self.cache={}
        for sid,rows in self.sources.items():
            self.cache={}
            if plan.origin and plan.origin not in rows:continue
            choices=[plan.origin] if plan.origin else list(rows)
            claudes=[a for a in choices if a in self.cllist]
            codex=[a for a in choices if a in self.cxlist]
            leader=max(claudes,key=lambda a:rows[a]['updated'],default=None)
            source=max(codex,key=lambda a:rows[a]['updated'],default=None)
            if source and len(codex)>1:
                try:
                    import unify
                    paths={aid:cx.safe_path(plan.accounts[aid],cx.existing(rows[aid]['body']),sid) for aid in codex}
                    if len({rows[a].get('workspace') for a in codex})>1:raise ValueError('项目归属冲突')
                    best=unify.verified_versions(paths,sid,rows,plan.receipts)
                    if source not in best:source=next(a for a in codex if a in best)
                except (OSError,ValueError,KeyError) as err:
                    plan.warnings.append(rows[source]['title']+' · '+str(err))
                    source=None
            if leader and len({str(rows[a]['body']).casefold() for a in claudes})>1:
                plan.warnings.append(rows[leader]['title']+' · Claude 正文归属冲突')
                leader=None
            side=None
            if claudes and codex:
                if not leader or not source:continue
                try:side=self.compare(sid,leader,source,rows)
                except (ValueError,KeyError,OSError,TypeError,AttributeError) as err:
                    plan.warnings.append(rows[source]['title']+' · '+str(err))
                    for to in self.cxlist:
                        if (to,sid) in native:replace.add((to,sid))
                    continue
            targets=[plan.dest] if plan.dest else list(plan.accounts)
            for to in targets:
                if to in plan.unavailable and not plan.preview_only:continue
                seed=None
                if to in self.cxlist:
                    if not leader:continue
                    if codex:
                        # Prefer the native path when Codex already has the
                        # latest version. If Claude is ahead, copy the native
                        # base plus its missing turns in one atomic import.
                        if side!='claude':continue
                        if (to,sid) in native:
                            replace.add((to,sid))
                            seed=native[to,sid][0] if to not in rows else None
                        elif to not in rows:continue
                    origin=leader
                elif side=='codex':origin=source
                elif leader and to not in rows:origin=leader
                elif side in ('same','claude'):
                    if leader==to:continue
                    origin=leader
                elif source:origin=source
                elif leader and leader!=to:origin=leader
                else:continue
                row=rows[origin]
                group=None
                try:
                    spec=self.spec(origin,row)
                    gid=spec['id']
                    group=plan.groups.setdefault(gid,dict(**spec,threads=0,create=0,copy=0,attach=0,issues=[]))
                    self.queue(origin,to,row,rows.get(to),group,seed)
                except (OSError,ValueError,KeyError,TypeError,AttributeError) as exc:
                    line=label(plan.accounts[to])+' · '+row['title']+' · '+str(exc)
                    (group['issues'] if group else plan.warnings).append(line)
        del self.cache
        if replace:
            # Remove a superseded native task and any empty project seed
            # that would otherwise survive a failed or skipped replacement.
            populated=set()
            for (to,src),tasks in plan.jobs.items():
                left=[]
                for gid,op,data in tasks:
                    if op=='copy' and (to,plan.copy_ids[data[0]]) in replace:
                        plan.groups[gid]['copy']-=1
                        continue
                    left.append((gid,op,data))
                    if op!='create':populated.add((to,gid))
                tasks[:]=left
            for (to,_),tasks in plan.jobs.items():
                left=[]
                for gid,op,data in tasks:
                    group=plan.groups[gid]
                    if op=='create' and group['threads'] and (to,gid) not in populated:
                        group['create']-=1
                    else:left.append((gid,op,data))
                tasks[:]=left
        for g in plan.groups.values():
            g['threads']=max(g['threads'],len(g.pop('_sids',())))

    def queue(self,src,to,row,old,g,seed):
        plan=self.plan
        a,b=plan.accounts[src],plan.accounts[to]
        sid=row['sid']
        g.setdefault('_sids',set()).add(sid)
        cwd=row['cwd']
        check_folder(cwd)
        if sid in self.busy:raise ValueError('任务进行中，未转换')
        if src in self.cxlist:
            file=cx.safe_path(a,cx.existing(row['body']),sid)
        else:file=row['body']
        fallback=text.stamp(datetime.fromtimestamp(max(row['created'],row['updated'] if not row['created'] else 0)/1000,timezone.utc))
        job=dict(sid=sid,title=row['title'],cwd=cwd,body=file,sourceTag=cx.signature(file),
                 fallback=fallback,append=False,toBody='-',toIndex='-')
        if (src in self.cxlist)!=(to in self.cxlist):
            owner='claude' if src in self.cllist else src
            cid=key(owner+':'+sid)
            job['nativeFork']=row.get('nativeFork') or plan.lib.parents.get(cid)
            job['linkedFork']=self.branches.get((cid,key(path_name(cwd))))
        if seed:
            prior=self.sources[sid][seed]
            if prior.get('workspace')!=g['id']:raise ValueError('原生项目与新进度不匹配')
            path=cx.safe_path(plan.accounts[seed],cx.existing(prior['body']),sid)
            if not text.difference(self.read(file,'claude',sid),self.read(path,'codex',sid)):
                raise ValueError('原生副本已有更新')
            job.update(seed=seed,prior=path,baseTag=cx.signature(path))
        if src in self.cllist:
            job.update(ptr=row['pointer'],pointerTag=cx.signature(row['pointer']))
        if to in self.cxlist:
            if not plan.desktop[to] and not plan.preview_only:raise ValueError('目标缺少桌面项目索引，未写入')
            if not g.get('roots') and g.get('unassigned'):raise ValueError('无项目目录')
            for path in g['roots']:check_folder(path)
            if sid in self.db[to] and not old:
                if not recoverable_codex(a,b,job,self.eligible.get(sid),self.db[to][sid]):
                    raise ValueError('目标已有归档或隐藏记录')
                job['restore']=True
            if old:
                if sid not in self.linked:raise ValueError('同编号但缺少跨平台同步记录，保留双方')
                if old.get('workspace')!=g['id']:raise ValueError('目标存在其他归属，未覆盖')
                target=cx.safe_path(b,cx.existing(old['body']),sid)
                job['toBody']=cx.signature(target)
                if not self.more(job,'claude',target,'codex'):return
                job.update(append=True,prior=target)
            else:
                if any((b['home']/'sessions').glob('*/*/*/rollout-*-'+sid+'.jsonl*')):
                    raise ValueError('目标发现未登记的同编号记录')
                if (not job.get('restore') or plan.restore) and (to,g['id']) not in self.destinations and not any(
                        s['id']==g['id'] for s in plan.lib.catalogs.get(to,{}).values()):
                    if not any(route[0]==to and any(k==g['id'] and op=='create' for k,op,_ in tasks)
                               for route,tasks in plan.jobs.items()):g['create']+=1
                    self.destinations[to,g['id']]=True
        else:
            leaf=self.leaves[to]
            if not leaf:raise ValueError('缺少目标 Code 会话目录')
            if sid in self.index[to] and not old:raise ValueError('目标已归档或正文缺失')
            same=src in self.cllist
            if old and same and old['updated']>=row['updated']:return
            name=(old['pointer'].name if old else row['pointer'].name if same
                  else 'local_'+str(uuid.uuid5(uuid.UUID(sid),'Relay/Claude'))+'.json')
            if not re.fullmatch(r'local_[a-zA-Z0-9_-]+\.json',name):raise ValueError('会话指针名称异常')
            job['name']=name
            if not old:
                seen=self.removed.get(b['name']+'|'+leaf.parent.name,[])
                prior=self.prior.get((to,sid))
                if prior and plan.dest and prior.get('undone') and prior.get('ok') and not prior.get('protected'):
                    proof=cx.job_path(prior['batch'],sid)/'removed.json'
                    if (prior['src']==src and prior['owner']==leaf.parent.name and prior['org']==leaf.name
                        and prior['file']==name and prior['pointerBefore'] is None and Path(prior['cwd'])==Path(cwd)
                        and cl.digest(proof)==prior['pointerAfter'] and job['sourceTag']==prior.get('sourceTag')):
                        job['restore']=True
                if (name in seen or prior) and not job.get('restore'):
                    raise ValueError('目标曾移除或撤销此会话')
                if (leaf/name).exists():raise ValueError('目标索引重名')
            else:
                if Path(old['cwd'])!=Path(cwd):raise ValueError('同一编号的项目目录冲突')
                job['toIndex']=cx.signature(old['pointer'])
            body=cl.transcript(b['home'],cwd,sid)
            job['toBody']=cl.stamp(body)
            if not same and not body.exists():
                if self.referenced is None:
                    self.referenced={ref for ref,_,_ in cl.references(self.profiles)}
                if sid in self.referenced:
                    raise ValueError('另一个 Claude 登录仍引用缺失的正文，未恢复共享内容')
            if not same and body.exists():
                if sid not in self.linked:raise ValueError('同编号但缺少跨平台同步记录，保留双方')
                more=self.more(job,'codex',body,'claude')
                if not more and old:return
                if more:
                    allowed={aid for aid in self.cllist if aid not in plan.unavailable
                             and (v:=self.sources[sid].get(aid)) and v['body']==body}
                    if not allowed or (plan.dest and not old):
                        raise ValueError('此正文已属于其他 Claude 登录，未覆盖')
                    others=cl.other_readers(self.profiles,sid,old['pointer'] if old else None,allowed)
                    if others is None or set(others)!=(allowed-{to}):
                        raise ValueError('共用正文，请在统一同步中选齐并退出相关 Claude 账号')
                    job.update(append=True,readers=others)
                elif len(self.read(file,'codex',sid))!=len(self.read(body,'claude',sid)):
                    raise ValueError('共享正文另有内容，未扩展可见范围')
        if job.get('restore'):
            plan.recoverable+=1
            if not plan.restore:
                raise ValueError('此前由 Relay 撤销，可在对象同步中选择恢复')
        if a['kind']!=b['kind']:g['converted']=g.get('converted',0)+1
        plan.jobs[to,src].append((g['id'],'exchange',job))
        plan.titles[key(src+':'+sid)]=job['title']
        if job.get('restore'):g['restore']=g.get('restore',0)+1
        else:g['copy']+=1

    def more(self,job,source,target,dest):
        original=self.read(job['body'],source,job['sid'])
        existing=self.read(target,dest,job['sid'])
        return bool(text.difference(original,existing))

    def verify(self,src,job):
        a=self.plan.accounts[src]
        sid=job['sid']
        if seed:=job.get('seed'):
            account=self.plan.accounts[seed]
            cx.safe_path(account,job['prior'],sid)
            if cx.signature(job['prior'])!=job['baseTag'] or sid in cx.in_progress(account):
                raise ValueError('原生副本已更新，请重新检测')
        if cx.signature(job['body'])!=job['sourceTag']:raise ValueError('来源正文已变化，请重新预览')
        if src in self.cllist:
            if cl.login(a)!=self.leaves[src] or cx.signature(job['ptr'])!=job['pointerTag']:
                raise ValueError('来源 Claude 索引已变化')
            if cl.transcript(a['home'],job['cwd'],sid)!=job['body']:raise ValueError('来源路径变化')
        else:
            cx.safe_path(a,job['body'],sid)
            if sid in cx.in_progress(a):raise ValueError('来源任务正在进行')
        check_folder(job['cwd'])

    def step(self,src,to,batch_id,tasks,run):
        plan=self.plan
        a,b=plan.accounts[src],plan.accounts[to]
        route=label(a)+' → '+label(b)
        errors=[]
        done=restored=extras=0
        if to in self.cxlist:
            for gid,_,job in tasks:plan.expected[to][gid].add(job['sid'])
            done,restored,extras=self.to_codex(a,b,batch_id,tasks,run,errors)
        else:
            if src in self.cxlist:
                live=Library([a],None)
                if live.issues:raise ValueError(' · '.join(live.issues))
            with cl.locked():
                history=cx.batches()
                if history and history[-1]['id']==batch_id:batch=history[-1]
                else:
                    batch=dict(id=batch_id,source=src,target=to,time=int(time.time()),items=[],claude=[],run=run)
                    history.append(batch)
                for gid,_,job in tasks:
                    try:
                        self.verify(src,job)
                        rows=None
                        if src in self.cxlist:
                            row=live.chats[key(src+':'+job['sid'])]
                            if (row.get('workspace') or row['project'])!=gid or row['title']!=job['title']:
                                raise ValueError('来源项目或标题已变化')
                            rows=read_body(job['body'],'codex',job['sid'],job['fallback'])
                            job['branch']=branch_for(job,'codex')
                        cl.publish(self.profiles,b,self.leaves[to],job,batch,history,plan.groups[gid],rows,
                                   lambda:self.verify(src,job))
                        done+=1
                    except (ValueError,KeyError,OSError,TypeError,AttributeError) as err:
                        errors.append(job['title']+' · '+str(err))
        return dict(route=route,done=done,restored=restored,extras=extras,claudeDone=done if to in self.cllist else 0,
                    errors=[route+' · '+v for v in errors])

    def to_codex(self,a,b,batch,tasks,run,errors):
        plan=self.plan
        src=a['id']
        cx.require_target(b)
        if not (b['home']/cx.links_ui.DB).is_file():raise ValueError('目标缺少桌面项目索引')
        with tempfile.TemporaryDirectory(dir=desk.DATA) as temp:
            stage=dict(a,kind='codex',home=Path(temp),extensions={},_relayForks={})
            seeds={job['seed'] for _,_,job in tasks if job.get('seed')}
            lib=Library([b]+[plan.accounts[aid] for aid in seeds],None)
            if lib.issues:raise ValueError(' · '.join(lib.issues))
            jobs={}
            for gid,_,job in tasks:
                try:
                    self.verify(src,job)
                    sid=job['sid']
                    spec=plan.groups[gid]
                    rows=read_body(job['body'],'claude',sid,job['fallback'])
                    if branch:=branch_for(job,'claude'):stage['_relayForks'][sid]=branch
                    when,output=stage_path(stage,sid,rows)
                    previous=[]
                    existing=lib.chats.get(key(b['id']+':'+sid))
                    if job.get('seed'):
                        root=lib.chats.get(key(job['seed']+':'+sid))
                        if existing or not root or root.get('workspace')!=gid:
                            raise ValueError('原生项目已变化')
                        cx.snapshot(job['prior'],output,sid)
                        previous=text.read(output,'codex',sid,job['fallback'])[0]
                    elif job['append']:
                        if not existing or existing.get('workspace')!=gid or cl.stamp(job['prior'])!=job['toBody']:
                            raise ValueError('目标会话或项目已变化')
                        cx.snapshot(job['prior'],output,sid)
                        previous=text.read(output,'codex',sid,job['fallback'])[0]
                    elif existing:raise ValueError('目标会话已出现')
                    delta=text.difference(rows,previous)
                    if not delta:raise ValueError('目标已有更新')
                    if previous:
                        base=cx.checksum(output)
                        size=output.stat().st_size
                    text.codex(output,sid,job['cwd'],delta,len(previous))
                    if previous:
                        with output.open('rb') as source:
                            source.seek(size)
                            tail=hashlib.file_digest(source,'sha256').hexdigest()
                        stage['extensions'][sid]=dict(base=base,tail=tail)
                    actual=text.read(output,'codex',sid,job['fallback'])[0]
                    if [r[:2] for r in actual]!=[r[:2] for r in rows]:raise ValueError('会话转换回读不符')
                    cid=key(src+':'+sid)
                    lib.add('codex',src,sid,job['cwd'],job['title'],when.timestamp(),when.timestamp(),output)
                    lib.catalogs.setdefault(src,{})[gid]=spec
                    lib.members[cid]=gid
                    lib.chats[cid]['workspace']=gid
                    jobs[cid]=job
                except (ValueError,KeyError,OSError,TypeError,AttributeError) as err:
                    errors.append(job['title']+' · '+str(err))
            if not jobs:return 0,0,0
            selection={}
            rec=[(job['sid'],lib.catalogs[src][lib.members[cid]],cx.signature(lib.refs[cid][1]))
                 for cid,job in jobs.items() if job.get('restore')]
            for item in cx.preview(lib,stage,b,{cid for cid,job in jobs.items() if not job.get('restore')}):
                cid=item['id']
                if item['status'] not in cx.ALLOWED:errors.append(jobs[cid]['title']+' · '+item['status'])
                else:selection[cid]=item['stamp']
            if not selection and not rec:return 0,0,0
            def guard(cid):
                job=jobs[cid]
                self.verify(src,job)
                if job['append'] and cl.stamp(job['prior'])!=job['toBody']:raise ValueError('目标已变化')
                if not job['append'] and not job.get('restore') and job['sid'] in cx.metadata(b):raise ValueError('目标已有相同编号')
            result=cx.apply(lib,stage,b,selection,batch,run=run,guard=guard,recoveries=rec)
            for cid,reason in result['failed']:errors.append(jobs[cid]['title']+' · '+reason)
            return result['done'],result['restored'],result['extras']
