"""Reconcile native Codex projects with the desktop's per-home sidebar."""
from contextlib import closing,contextmanager
from pathlib import Path
import json
import os
import sqlite3
import time

from library import key,path_name

PROJECTS='local-projects'
ORDER='project-order'
ASSIGN='thread-project-assignments'
HOSTS='thread-project-membership-host-ids'
LOOSE='projectless-thread-ids'
THREADS='sidebar-project-thread-orders'
MAPPING='app-server-project-id-by-legacy-project-id-by-host'
TYPES={PROJECTS:dict,ORDER:list,ASSIGN:dict,HOSTS:dict,LOOSE:list,THREADS:dict,MAPPING:dict}
DB='.codex-global-state.sqlite'


def load(db):
    fields={k:t() for k,t in TYPES.items()}
    for k,value in db.execute("SELECT key,value FROM settings WHERE scope='global' AND key IN ("
                              +','.join('?'*len(TYPES))+')',list(TYPES)):
        data=json.loads(value)
        if not isinstance(data,TYPES[k]):raise ValueError('Codex 桌面项目索引格式已变化。')
        fields[k]=data
    return fields


def read(home):
    path=home/DB
    if not path.is_file():return {k:t() for k,t in TYPES.items()}
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True,timeout=4)) as db:
        return load(db)


def root(path):
    return os.path.normcase(path_name(path))


def identity(name,paths):
    return name.casefold(),tuple(sorted(root(p) for p in paths))


def match_local(home,fields,native):
    # The old local-* key and the UUID in project_roots need not be equal.
    aliases={}
    host='local:'+str(home)
    byid=fields[MAPPING].get(host,{})
    if not isinstance(byid,dict):raise ValueError('桌面项目对照表格式已变化')
    matches={}
    for pid,spec in native.items():
        matches.setdefault(identity(spec['name'],spec['roots']),[]).append(pid)
    for local,p in fields[PROJECTS].items():
        if not isinstance(p,dict) or not isinstance(p.get('name'),str) or not isinstance(p.get('rootPaths'),list):
            raise ValueError('本机桌面项目格式已变化，请刷新。')
        pid=byid.get(local,local)
        if pid in native:aliases[local]=pid
        elif p['rootPaths']:
            possible=matches.get(identity(p['name'],p['rootPaths']),[])
            if len(possible)==1:aliases[local]=possible[0]
    return aliases


class Projects:
    """Use explicit membership before any directory inference, per account."""
    def __init__(self,home,native):
        f=self.fields=read(home)
        aliases=self.aliases=match_local(home,f,native)
        self.desktop=(home/DB).is_file()
        self.catalog=dict(native)
        for local,p in f[PROJECTS].items():
            if local in aliases:continue
            paths=[path_name(x) for x in p['rootPaths']]
            origin=None if paths else local
            gid=key(('project',p['name'],sorted(paths),origin))
            self.catalog[local]=dict(id=gid,name=p['name'],roots=paths,origin=origin)
            aliases[local]=local
        self.loose=set(f[LOOSE])
        self.ordered=set(f[ORDER]).intersection(f[PROJECTS])
        self.roots={}
        for pid,spec in self.catalog.items():
            for path in spec['roots']:
                if Path(path).is_absolute():self.roots.setdefault(root(path),set()).add(pid)

    def resolve(self,sid,cwd,pid):
        if self.fields[HOSTS].get(sid,'local')!='local':return 'unknown'
        link=self.fields[ASSIGN].get(sid)
        if link is not None:
            if sid in self.loose or not isinstance(link,dict) or link.get('projectKind')!='local':return 'unknown'
            local=link.get('projectId')
            mapped=self.aliases.get(local,local)
            if mapped not in self.catalog or (pid and mapped!=pid):return 'unknown'
            return mapped
        if sid in self.loose:return None if not pid else 'unknown'
        if pid:return pid if pid in self.catalog else 'unknown'
        if cwd:
            path=Path(root(cwd))
            for base in [path,*path.parents]:
                choices=self.roots.get(str(base))
                if choices:return next(iter(choices)) if len(choices)==1 else 'unknown'
        return None

    def bind(self,lib,account,sid,cwd,pid=None):
        cid=key(account+':'+sid)
        match=self.resolve(sid,cwd,pid)
        lib.members[cid]=match
        if match:
            lib.chats[cid]['workspace']=self.catalog[match]['id'] if match in self.catalog else 'unknown'
        if sid in self.loose:lib.unassigned.add(cid)
        # The UUID can be correct in the index while the desktop list is
        # missing this project's local key. Offer to republish the link
        # in the selected project, never infer permission from the path.
        if match and match!='unknown':
            link=self.fields[ASSIGN].get(sid)
            if not pid or self.desktop and (not link or link.get('projectId') not in self.ordered):
                lib.incomplete.add(cid)


@contextmanager
def edit(home):
    path=home/DB
    if not path.exists():
        # Standalone CLI homes have no desktop database. Never create a
        # partial global settings database or overwrite a legacy JSON store.
        yield None
        return
    if path.is_symlink() or path.resolve().parent!=home.resolve():
        raise ValueError('桌面索引不在目标账号目录下')
    try:
        with closing(sqlite3.connect(path.as_uri()+'?mode=rw',uri=True,timeout=5)) as db,db:
            db.execute('BEGIN IMMEDIATE')
            f=load(db)
            dump=lambda v:json.dumps(v,ensure_ascii=False,separators=(',',':'))
            before={k:dump(v) for k,v in f.items()}
            yield f
            for k,value in f.items():
                text=dump(value)
                if text!=before[k]:
                    db.execute("INSERT INTO settings(scope,key,value) VALUES('global',?,?) "
                               "ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value",(k,text))
            if load(db)!=f:raise ValueError('目标桌面项目回读未通过')
    except sqlite3.Error as e:
        raise ValueError('Codex 桌面索引写入失败，请确认已退出目标账号。') from e


def publish(home,pid,spec,batch,save,sid=None):
    """Register only target-local IDs. Never copy a source account's settings."""
    with edit(home) as f:
        if f is None:return
        aliases=match_local(home,f,{pid:spec})
        found=[k for k,v in aliases.items() if v==pid]
        if len(found)>1:raise ValueError('同一原生项目对应多个桌面项目，已停止')
        local=found[0] if found else pid
        changes=batch.setdefault('sidebar',{})
        delta=changes.setdefault(pid,{'local':local,'links':{}})
        if delta['local']!=local:raise ValueError('目标项目已发生变化')
        if local not in f[PROJECTS]:
            now=int(time.time()*1000)
            f[PROJECTS][local]=dict(id=local,name=spec['name'],rootPaths=spec['roots'],createdAt=now,updatedAt=now)
            delta['added']=f[PROJECTS][local]
            if not any(item['pid']==pid for item in batch.get('created',[])):
                # This batch created a list entry, never the native project.
                batch.setdefault('published',[]).append(dict(pid=pid))
        if local not in f[ORDER]:
            f[ORDER].append(local)
            delta['ordered']=True
        host='local:'+str(home)
        target=f[MAPPING].setdefault(host,{})
        if local in target and target[local]!=pid:raise ValueError('本机项目对照表冲突')
        if local not in target:
            target[local]=pid
            delta['mapped']=True
        if sid:
            assignment=dict(projectKind='local',projectId=local)
            existing=f[ASSIGN].get(sid)
            if existing and existing!=assignment:raise ValueError('目标桌面归属发生变化')
            if sid in f[LOOSE] or f[HOSTS].get(sid,'local')!='local':
                raise ValueError('目标已指定为独立会话或其他主机，保留原状')
            order=f[THREADS].setdefault(local,{'threadIds':[]})
            if not isinstance(order,dict) or not isinstance(order.get('threadIds'),list):
                raise ValueError('桌面会话顺序格式已变化')
            delta['links'].setdefault(sid,dict(assigned=not existing,host=sid not in f[HOSTS],
                                               ordered=sid not in order['threadIds']))
            f[ASSIGN][sid]=assignment
            f[HOSTS][sid]='local'
            if sid not in order['threadIds']:order['threadIds'].append(sid)
        save()


def independent(home,sid,batch,save):
    # An ungrouped source may share a directory with a target-only project.
    with edit(home) as f:
        if f is None:return
        if sid in f[ASSIGN]:raise ValueError('目标已有桌面项目归属，未覆盖')
        if sid not in f[LOOSE]:
            f[LOOSE].append(sid)
            batch.setdefault('standalone',[]).append(sid)
            save()


def unpublish(home,batch):
    if not batch.get('sidebar') and not batch.get('standalone'):return
    undone={e['sid'] for k in ('links','items') for e in batch.get(k,[]) if e.get('undone')}
    removable={e['pid'] for e in batch.get('created',[]) if e.get('undone')}
    published={e['pid']:e for e in batch.get('published',[]) if not e.get('undone') and not e.get('protected')}
    with edit(home) as f:
        if f is None:
            for entry in published.values():entry['protected']=True
            return
        for sid in batch.get('standalone',[]):
            if sid in undone and sid in f[LOOSE]:f[LOOSE].remove(sid)
        for pid,delta in batch.get('sidebar',{}).items():
            local=delta['local']
            for sid,change in delta['links'].items():
                if sid not in undone:continue
                if f[ASSIGN].get(sid)!=dict(projectKind='local',projectId=local):continue
                if change['assigned']:f[ASSIGN].pop(sid)
                if change['host'] and f[HOSTS].get(sid)=='local':f[HOSTS].pop(sid)
                seq=f[THREADS].get(local,{}).get('threadIds',[])
                if change['ordered'] and sid in seq:seq.remove(sid)
            repair=published.get(pid)
            if pid not in removable and not repair:continue
            host='local:'+str(home)
            target=f[MAPPING].get(host,{})
            if repair:
                if (not delta.get('added') or f[PROJECTS].get(local)!=delta['added'] or
                        any(p.get('projectId')==local for p in f[ASSIGN].values()) or
                        f[THREADS].get(local,{}).get('threadIds') or target.get(local)!=pid):
                    repair['protected']=True
                    continue
                repair['undone']=True
            if delta.get('mapped') and target.get(local)==pid:target.pop(local)
            if not delta.get('added') or f[PROJECTS].get(local)!=delta['added']:continue
            if any(p.get('projectId')==local for p in f[ASSIGN].values()):continue
            if f[THREADS].get(local,{}).get('threadIds'):continue
            f[PROJECTS].pop(local)
            if delta.get('ordered') and local in f[ORDER]:f[ORDER].remove(local)
            if f[THREADS].get(local)=={'threadIds':[]}:f[THREADS].pop(local)



def expand_projects(home):
    """Only change the Projects disclosure for a single identifiable local owner."""
    path=home/DB
    if not path.exists() or path.is_symlink() or path.resolve().parent!=home.resolve():return False
    key='sidebar-collapsed-sections-v1'
    with closing(sqlite3.connect(path.as_uri()+'?mode=rw',uri=True,timeout=5)) as db,db:
        db.execute('BEGIN IMMEDIATE')
        rows=[(s,json.loads(v)) for s,v in db.execute(
            "SELECT scope,value FROM settings WHERE key=? AND scope LIKE 'electron-owner-atoms:%' "
            "AND scope!='electron-owner-atoms:signed-out'",(key,))]
        if len(rows)!=1:return False
        scope,state=rows[0]
        if not isinstance(state,dict):return False
        if state.get('threads') is True:
            state['threads']=False
            db.execute('UPDATE settings SET value=? WHERE scope=? AND key=?',
                       (json.dumps(state,separators=(',',':')),scope,key))
        return True
