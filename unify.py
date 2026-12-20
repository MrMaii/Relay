"""Read a single project/account snapshot. Apply only the groups explicitly confirmed."""
from collections import defaultdict, deque
from contextlib import ExitStack
from pathlib import Path
import tempfile
import uuid

import codex_sync as cx
import exchange
import claude_index as cl
import desktop as desk
from library import key, Library, UUID


def versions(copies, sid):
    """Choose the longest verifiable history, never newest timestamp or account order."""
    paths={}
    with ExitStack() as stack:
        tmp=None
        for i,(aid,file) in enumerate(copies.items()):
            if file.suffix=='.zst':
                if not tmp:tmp=stack.enter_context(tempfile.TemporaryDirectory(dir=desk.DATA))
                out=Path(tmp)/str(i)
                cx.snapshot(file,out,sid)
                paths[aid]=out
            else:paths[aid]=file
        sizes={aid:p.stat().st_size for aid,p in paths.items()}
        best=max(sizes,key=sizes.get)
        if not all(cx.prefix(f,paths[best]) for aid,f in paths.items() if aid!=best):
            raise ValueError('同一会话有不同分支，保留各自版本')
        return {aid for aid in paths if sizes[aid]==sizes[best]}


def verified_versions(copies,sid,rows,receipts):
    """A native import mutates local registration metadata. Trust equivalence
    only for exact before/after digests from completed imports. Two synthetic
    continuations are equivalent when *both* their verified base versions and
    the exact bytes appended are equivalent. Never infer this from timestamps
    or from the visible text alone.
    """
    parent={}
    def root(value):
        while value in parent:
            parent[value]=parent.get(parent[value],parent[value])
            value=parent[value]
        return value
    def link(left,right):
        a,b=root(left),root(right)
        if a!=b:parent[b]=a

    valid=defaultdict(set)
    extensions=[]
    for src,dst,entry in receipts.get(sid,()):
        hashes=entry.get('hashes') or {}
        if not hashes.get(src) or not hashes.get(dst):continue
        link(hashes[src],hashes[dst])
        proof=entry.get('extension')
        if proof:extensions.append((proof['base'],proof['tail'],hashes[src]))
        for aid in (src,dst):
            if aid in copies and rows[aid]['title']==entry.get('titles',{}).get(aid):
                valid[aid].add(hashes[aid])
    if len(valid)==len(copies):
        # Receipts are chronological. Each extension's base predates the
        # extension, including when a fresh account joins a later union.
        equivalents={}
        for base,tail,result in extensions:
            prior=equivalents.setdefault((root(base),tail),result)
            link(prior,result)
        exact=set()
        for aid,file in copies.items():
            digest=cx.plain_checksum(file)
            if digest not in valid[aid]:break
            exact.add(root(digest))
        else:
            if len(exact)==1:return set(copies)
    return versions(copies,sid)


def identity(p):
    return (p['id'],p['kind'],p['label'],str(p['home'].resolve()),str(p['dir'].resolve()),p.get('hidden',False),
            # A login switch may leave a directory in place. Observe only
            # file metadata for Codex, never parse or copy the login file.
            cl.login(p) if p['kind']=='claude' else cl.stamp(p['home']/'auth.json'),
            (p['home']/cx.links_ui.DB).is_file())


def registries(items):
    # New or removed logins can change who consumes a shared Claude file.
    return {(p['id'],p['dir'].resolve()) for p in items if p['kind']=='claude'}


def last_run():
    return next((b['run'] for b in reversed(cx.batches()) if b.get('run') and cx.pending(b)),None)


def undo(items,run):
    if not run or run!=last_run():raise ValueError('可撤销的批次已变化，请重新预览')
    targets={p['id']:p for p in items}
    details=[]
    for batch in reversed(cx.batches()):
        if batch.get('run')!=run or not cx.pending(batch):continue
        target=targets.get(batch['target'])
        if not target:raise ValueError('无法找到目标账号')
        try:
            result=(cl.undo(items,target,batch['id']) if target['kind']=='claude' else
                    cx.undo(dict(target,hidden=False),batch['id']))
            details.append(target['label']+' · '+result['details'])
        except (OSError,ValueError) as e:details.append(target['label']+' · '+str(e))
    return dict(details='\n'.join(details))


class Plan:
    def __init__(self,items,req):
        origin,dest=req.get('source'),req.get('target')
        selected=exchange.select(items,req)
        pool=[p for p in selected if p['kind']=='codex']
        self.mixed=len(pool)!=len(selected)
        self.run=not origin or self.mixed
        self.exchange=None
        if len({p['home'].resolve() for p in pool})!=len(pool):raise ValueError('账号目录重合')
        self.identities=[identity(p) for p in selected]
        self.registries=registries(items) if self.mixed else None
        self.desktop={p['id']:(p['home']/cx.links_ui.DB).is_file() for p in pool}
        self.accounts={p['id']:dict(p,hidden=False) for p in pool}
        self.origin,self.dest=origin,dest
        self.restore=bool(origin and dest and req.get('restoreUndone') is True)
        self.recoverable=0
        self.lib=Library(pool,None)
        self.token=str(uuid.uuid4())
        self.groups={}
        self.jobs=defaultdict(list)
        self.copy_ids={}
        self.expected=defaultdict(lambda:defaultdict(set))
        self.queue=None
        self.unavailable={}
        self.preview_only=False
        self.warnings=list(self.lib.issues)
        self.receipts=defaultdict(list)
        for batch in cx.batches():
            for row in batch['items']:
                if row.get('ok') and not row.get('undone'):
                    self.receipts[row['sid']].append((batch['source'],batch['target'],row))
        self.titles={c['id']:c['title'] for c in self.lib.chats.values()}
        if len(pool)>=2 or not self.mixed:self.inspect()
        if self.mixed:self.exchange=exchange.Exchange(self,items,selected)
        self.accounts={p['id']:self.accounts[p['id']] for p in selected}
        del self.lib,self.receipts

    def inspect(self):
        lib,accounts=self.lib,self.accounts
        targets=[self.dest] if self.dest else list(accounts)
        for aid in targets:
            p=accounts[aid]
            if not p['home'].is_dir():self.unavailable[aid]='尚未初始化'
            elif desk.locked(p['dir']):
                self.unavailable[aid]='运行中，只能预览' if self.dest else '运行中，只作来源'
                if self.dest:self.preview_only=True
        if len(accounts)<2:
            self.warnings.append('需要至少两个 Codex 账号')
            return
        if lib.issues:return
        present=defaultdict(dict)
        refs=defaultdict(dict)
        source_groups={}
        ambiguous=set()
        busy=set()
        db={}
        for aid,p in accounts.items():
            busy.update(cx.in_progress(p))
            db[aid]=cx.metadata(p)
            for pid,spec in lib.catalogs.get(aid,{}).items():
                gid=spec['id']
                if gid in present[aid]:ambiguous.add(gid)
                present[aid][gid]=pid
                if not self.origin or self.origin==aid:
                    source_groups.setdefault(gid,aid)
                    self.groups.setdefault(gid,dict(**spec,threads=0,create=0,copy=0,attach=0,issues=[]))
        for cid,c in lib.chats.items():
            _,file,_,sid=lib.refs[cid]
            if UUID.fullmatch(sid):refs[sid][c['account']]=c
        for gid,group in self.groups.items():
            if gid in ambiguous:
                group['issues'].append('同一账号存在重名且根目录相同的项目，未自动合并')
                continue
            if any(not Path(path).is_absolute() or Path(path).drive.startswith('\\\\') or
                   not Path(path).is_dir() for path in group['roots']):
                group['issues'].append('根目录不可访问，已保留原状')
                ambiguous.add(gid)
                continue
            for aid in targets:
                if (self.preview_only or aid not in self.unavailable) and gid not in present[aid]:
                    self.jobs[aid,source_groups[gid]].append((gid,'create',None))
                    group['create']+=1
        routes={}
        prior=set()
        history=cx.batches()
        if self.dest:
            recoveries=cx.recovery_entries(history,accounts[self.origin],accounts[self.dest])
            fields=cx.links_ui.read(accounts[self.dest]['home']) if recoveries else None
        for batch in history:
            for item in batch['items']:
                if item.get('ok') and not item.get('undone'):
                    prior.add((batch['target'],item['sid']))
        for sid,rows in refs.items():
            if self.origin and self.origin not in rows:continue
            c=rows[self.origin] if self.origin else next(iter(rows.values()))
            gids={r['workspace'] for r in rows.values() if r.get('workspace')}
            gid=c.get('workspace') or (next(iter(gids)) if gids and not self.origin else c['project'])
            if gid not in self.groups:
                if gids and (not self.origin or c.get('workspace')):
                    self.warnings.append(c['title']+' · 项目归属未知')
                    continue
                cwd=lib.projects[c['project']]
                self.groups[gid]=dict(id=gid,name=cwd['name'],roots=[cwd['path']],unassigned=True,
                                      threads=0,create=0,copy=0,attach=0,issues=[])
            g=self.groups[gid]
            g['threads']+=1
            if self.mixed:g.setdefault('_sids',set()).add(sid)
            if gid in ambiguous:continue
            try:
                if len(gids)>1 or (gids and gid not in gids):raise ValueError('项目归属冲突')
                if sid in busy:raise ValueError('任务进行中')
                raw={}
                for aid,row in rows.items():
                    f=lib.refs[row['id']][1]
                    if not f:raise ValueError('缺少原始会话')
                    file=cx.existing(cx.safe_path(accounts[aid],f,sid))
                    if not file:raise ValueError('缺少原始会话')
                    raw[aid]=cx.safe_path(accounts[aid],file,sid)
                tags={aid:cx.signature(f) for aid,f in raw.items()}
                full=verified_versions(raw,sid,rows,self.receipts) if len(raw)>1 else set(raw)
                if any(cx.signature(f)!=tags[aid] for aid,f in raw.items()):raise ValueError('会话正在更新')
                # Prefer the original over a synced copy even if the account
                # order changed. Missing destination bindings can be repaired.
                winner=self.origin or min((a for a in rows if a in full),key=lambda a:(
                    not rows[a].get('workspace'),(a,sid) in prior,rows[a]['id'] in lib.incomplete))
                if winner not in full:raise ValueError('目标有更新，未覆盖')
                if gids and not rows[winner].get('workspace'):raise ValueError('较新版本缺少项目归属，请先核对')
                if self.origin and not gids and len({r['project'] for r in rows.values()})>1:
                    raise ValueError('工作目录不一致')
                cid=rows[winner]['id']
                for aid in targets:
                    if aid==winner or (aid in self.unavailable and not self.preview_only):continue
                    dst=accounts[aid]
                    if aid in full:
                        repair=rows[aid]['id'] in lib.incomplete and (self.origin or (aid,sid) in prior)
                        if gids and (not rows[aid].get('workspace') or repair):
                            if rows[aid]['id'] in lib.unassigned:
                                g['issues'].append(dst['label']+' · 目标已明确指定为独立会话')
                                continue
                            row=db[aid].get(sid)
                            if not row or row['archived']:
                                g['issues'].append(dst['label']+' · 目标未登记或已归档')
                                continue
                            self.jobs[aid,winner].append((gid,'attach',(sid,row['updated_at_ms'],tags[winner],tags[aid])))
                            g['attach']+=1
                        continue
                    if (self.dest and gids and sid in recoveries and
                        cx.can_recover(accounts[winner],dst,sid,recoveries[sid],db[aid].get(sid),raw[winner],fields)):
                        self.recoverable+=1
                        if self.restore:
                            self.jobs[aid,winner].append((gid,'restore',(sid,tags[winner])))
                            g['restore']=g.get('restore',0)+1
                        else:g['issues'].append(c['title']+' · 此前由 Relay 撤销并归档')
                        continue
                    if (aid,sid) in prior and sid not in db[aid]:
                        g['issues'].append(dst['label']+' · '+c['title']+' · 目标已移除')
                        continue
                    route=(aid,winner)
                    if route not in routes:
                        routes[route]={r['id']:r for r in cx.preview(lib,accounts[winner],dst)}
                    item=routes[route][cid]
                    if item['status']=='已同步':continue
                    if item['status'] not in cx.ALLOWED:
                        g['issues'].append(dst['label']+' · '+c['title']+' · '+item['status'])
                        continue
                    self.copy_ids[cid]=sid
                    self.jobs[route].append((gid,'copy',(cid,item['stamp'])))
                    g['copy']+=1
            except (ValueError,OSError,KeyError) as e:
                g['issues'].append(c['title']+' · '+str(e))

        # A real empty source project is portable. A project whose members
        # were all blocked, removed or archived must not show up as an empty
        # substitute on that specific receiving account.
        populated={(to,gid) for (to,_),jobs in self.jobs.items() for gid,op,_ in jobs if op!='create'}
        for route,jobs in self.jobs.items():
            keep=[]
            for gid,op,data in jobs:
                group=self.groups[gid]
                if op=='create' and group['threads'] and (route[0],gid) not in populated:
                    group['create']-=1
                else:keep.append((gid,op,data))
            self.jobs[route]=keep

        # A native-only import can predate the first desktop launch. There is
        # no thread on an empty project to carry a later sidebar repair. Offer
        # the missing entry only for a known Relay creation, never infer it
        # from a matching directory or republish a user's removed sidebar row.
        unpublished={}
        for batch in history:
            aid=batch['target']
            if aid not in targets or not self.desktop[aid] or aid in self.unavailable:continue
            for item in batch.get('created',[]):
                pid,gid=item['pid'],item['group']
                if (not item.get('undone') and not item.get('protected') and
                        present[aid].get(gid)==pid and pid not in batch.get('sidebar',{})):
                    unpublished[aid,pid]=gid
            for pid in batch.get('sidebar',{}):unpublished.pop((aid,pid),None)
        sidebars={}
        for (aid,pid),gid in unpublished.items():
            group=self.groups.get(gid)
            if not group or group['threads'] or gid in ambiguous:continue
            source=self.origin or next((k for k in accounts if k!=aid and gid in present[k]),None)
            if not source or source==aid:continue
            if aid not in sidebars:
                home=accounts[aid]['home']
                sidebars[aid]=set(cx.links_ui.match_local(home,cx.links_ui.read(home),cx.catalog(home)).values())
            if pid in sidebars[aid]:continue
            self.jobs[aid,source].append((gid,'publish',pid))
            group['publish']=group.get('publish',0)+1


    def session_id(self,src,op,data):
        if op=='copy':return data[0]
        if op in ('restore','attach'):return key(src+':'+data[0])
        if op=='exchange':return key(src+':'+data['sid'])
        return None

    def public(self):
        destinations=defaultdict(set)
        for (target,_),jobs in self.jobs.items():
            for gid,_,_ in jobs:destinations[gid].add(target)
        sessions=defaultdict(list)
        if self.dest:
            for (_,src),jobs in self.jobs.items():
                for gid,op,data in jobs:
                    if cid:=self.session_id(src,op,data):
                        action='restore' if op=='exchange' and data.get('restore') else op
                        sessions[gid].append(dict(id=cid,title=self.titles.get(cid,'会话'),op=action))
        projects=[dict(g,targets=sorted(destinations[gid]),sessions=sessions[gid]) for gid,g in self.groups.items()]
        return dict(recoverable=self.recoverable,token=self.token,previewOnly=self.preview_only,projects=projects,warnings=self.warnings,
            accounts=[dict(id=k,label=p['label'],kind=p['kind'],desktop=self.desktop[k],blocked=self.unavailable.get(k,'')) for k,p in self.accounts.items()],
            last=last_run() if self.run else None)

    def begin(self,chosen,expand=False,restore=False,sessions=None):
        if self.preview_only:raise ValueError('此预览只读，请完全退出目标账号并重新检测。')
        if self.dest:
            if self.accounts[self.dest]['kind']=='codex':cx.require_target(self.accounts[self.dest])
            else:cl.guarded(self.accounts[self.dest],self.exchange.leaves[self.dest])
        if self.queue is not None:raise ValueError('已开始处理此预览')
        if not chosen or not set(chosen)<=self.groups.keys():raise ValueError('请重新选择项目')
        if sessions is not None:
            valid={self.session_id(src,op,data) for (_,src),tasks in self.jobs.items()
                   for gid,op,data in tasks if gid in chosen}
            valid.discard(None)
            if (not self.dest or not isinstance(sessions,list) or not sessions
                    or not all(isinstance(x,str) for x in sessions) or not set(sessions)<=valid):
                raise ValueError('会话选择无效，请重新预览')
            sessions=set(sessions)
        if restore is not True and any(
                gid in chosen and (op=='restore' or (op=='exchange' and data.get('restore')))
                and (sessions is None or self.session_id(src,op,data) in sessions)
                for (_,src),tasks in self.jobs.items() for gid,op,data in tasks):
            raise ValueError('请再次确认恢复已撤销的副本')
        self.expand=expand is True
        self.queue=deque()
        normal=deque()
        for (to,src),tasks in self.jobs.items():
            batch=str(uuid.uuid4())
            work=[t for t in tasks if t[0] in chosen and
                  (sessions is None or self.session_id(src,t[1],t[2]) in sessions or
                   (not self.groups[t[0]]['threads'] and t[1] in ('create','publish')))]
            # The native copy / attach path creates the project itself for
            # partial picks. Don't enqueue a seed for an omitted session.
            # A fresh recipient may use a selected Codex's unmodified base
            # and Claude's newer turns. Consume all such bases before another
            # route appends to them, even if a later source also has a seed.
            def seeded(task):return task[1]=='exchange' and bool(task[2].get('seed'))
            first=[item for item in work if seeded(item)]
            later=[item for item in work if not seeded(item)]
            cold=str(uuid.uuid4()) if first else None
            for i in range(0,len(first),8):self.queue.append((src,to,cold,first[i:i+8]))
            for i in range(0,len(later),8):normal.append((src,to,batch,later[i:i+8]))
        self.queue.extend(normal)
        return dict(total=len(self.queue))

    def step(self,items,index,*,stop=False):
        if not self.queue or len(self.queue)!=index:raise ValueError('操作批次已变化，请重新预览')
        if (self.identities!=[identity(p) for p in items if p['id'] in self.accounts]
                or self.mixed and self.registries!=registries(items)):
            self.queue.clear()
            raise ValueError('账号列表已变化，请重新预览')
        if stop:
            self.queue.clear()
            result=dict(done=0,extras=0,errors=[],route='已停止')
        else:
            result=self._step()
        if self.queue:return result
        result['reports']=[]
        result['hints']=[]
        for aid,expected in self.expected.items():
            target=self.accounts[aid]
            try:
                report=cx.verify_projects(target,expected,self.groups)
                result['reports'].extend(report)
                for row in report:
                    if not row['ok']:
                        result['errors'].append(f"{row['account']} · {row['name']} · 项目归属回读不符，未计为通过")
                if self.expand and any(row['ok'] and row['desktop'] for row in report):
                    cx.require_target(target)
                    try:shown=cx.links_ui.expand_projects(target['home'])
                    except (ValueError,OSError,cx.sqlite3.Error):shown=False
                    if not shown:result['hints'].append(target['label']+' · 请在 Codex 手动展开「项目」')
            except (ValueError,KeyError,OSError,RuntimeError,cx.sqlite3.Error) as e:
                result['errors'].append(target['label']+' · 无法完成项目核验 · '+str(e))
        return result

    def _step(self):
        src,to,batch,tasks=self.queue.popleft()
        if self.accounts[src]['kind']=='claude' or self.accounts[to]['kind']=='claude':
            try:return self.exchange.step(src,to,batch,tasks,self.token)
            except (ValueError,KeyError,OSError,RuntimeError,cx.sqlite3.Error) as err:
                route=exchange.label(self.accounts[src])+' → '+exchange.label(self.accounts[to])
                return dict(done=0,extras=0,errors=[route+' · '+str(err)],route=route)
        # Verify precisely the attempted groups, including failures. Groups
        # past a user stop are never written or counted as missing.
        for gid,op,data in tasks:
            if self.groups[gid].get('unassigned'):continue
            members=self.expected[to][gid]
            if op=='copy':members.add(self.copy_ids[data[0]])
            elif op in ('attach','restore'):members.add(data[0])
        a,b=self.accounts[src],self.accounts[to]
        label=a['label']+' → '+b['label']
        try:
            cx.require_target(b)
            live=Library([a,b],None)
            if live.issues:raise ValueError(' · '.join(live.issues))
            seeds,links,selection,recoveries=[],[],{},[]
            specs={s['id']:s for s in live.catalogs.get(src,{}).values()}
            for gid,op,data in tasks:
                if op=='copy':
                    cid,tag=data
                    row=live.chats.get(cid)
                    if not row or (row.get('workspace') or row['project'])!=gid:
                        raise ValueError('来源项目已变化，请重新预览')
                    selection[cid]=tag
                elif gid not in specs:raise ValueError('来源项目已变化，请重新预览')
                elif op=='create':seeds.append(specs[gid])
                elif op=='publish':
                    if cx.catalog(b['home']).get(data,{}).get('id')!=gid:
                        raise ValueError('目标项目已变化，请重新预览')
                    seeds.append(specs[gid])
                elif op=='restore':
                    sid,tag=data
                    cid=key(src+':'+sid)
                    if not self.restore or live.chats[cid].get('workspace')!=gid:
                        raise ValueError('恢复范围已变化，请重新预览')
                    recoveries.append((sid,specs[gid],tag))
                else:
                    sid,stamp,sig1,sig2=data
                    if sid in cx.in_progress(a) or sid in cx.in_progress(b):raise ValueError('任务进行中')
                    for aid,tag in ((src,sig1),(to,sig2)):
                        cid=key(aid+':'+sid)
                        if aid==src and live.chats[cid].get('workspace')!=gid:raise ValueError('项目归属已变化')
                        if aid==to and (cid in live.unassigned or live.chats[cid].get('workspace') not in (None,gid)):
                            raise ValueError('目标归属已变化')
                        if cx.signature(cx.existing(live.refs[cid][1]))!=tag:raise ValueError('会话已变化')
                    links.append((sid,specs[gid],stamp))
            result=cx.apply(live,a,b,selection,batch,seeds=seeds,links=links,recoveries=recoveries,run=self.token if not self.origin else None)
            errors=[]
            for cid,msg in result['failed']:
                info=live.chats.get(cid) or self.groups.get(cid) or {}
                errors.append(label+' · '+(info.get('title') or info.get('name') or '项目归属')+' · '+msg)
            return dict(done=result['done'],restored=result.get('restored',0),extras=result['extras'],errors=errors,route=label)
        except (ValueError,KeyError,OSError,RuntimeError,cx.sqlite3.Error) as e:
            return dict(done=0,extras=0,errors=[label+' · '+str(e)],route=label)
