"""Read local chat metadata. Never write to a provider's history databases."""
import hashlib
import json
import os
import re
import sqlite3
from collections import defaultdict
from contextlib import closing
from functools import lru_cache
from pathlib import Path

UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
SOURCES = ("claude", "codex")


def key(value):
    return hashlib.sha256(str(value).casefold().encode()).hexdigest()[:20]


def path_name(s):
    return os.path.normpath(str(s).removeprefix("\\\\?\\"))


def read_json(file):
    return json.loads(file.read_bytes())


def database(home, name):
    files = [p for p in home.glob(f"{name}_*.sqlite") if p.stem.split('_')[-1].isdigit()]
    return max(files, key=lambda p: int(p.stem.split('_')[-1]), default=None)


def connect(path):
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=2)
    db.row_factory = sqlite3.Row
    return closing(db)


@lru_cache(maxsize=6000)
def pointer(file, mtime):
    try:
        # Some registry entries contain multi-MB snapshots after the title.
        with file.open('rb') as stream:
            chunk = stream.read(32768)
            if b'"isArchived"' in chunk and b'"title"' in chunk:
                fields = {}
                for k in ('cliSessionId', 'cwd', 'title', 'isArchived', 'lastActivityAt', 'createdAt'):
                    m = re.search(rb'"'+k.encode()+rb'"\s*:\s*', chunk)
                    if m:
                        fields[k] = json.JSONDecoder().raw_decode(chunk[m.end():].decode('utf8', 'ignore'))[0]
                if len(fields)==6:
                    if b'forkedFrom' not in chunk and b'parentSessionId' not in chunk:return fields
        obj = read_json(file)
        return {'forkedFromId':fork_source(obj)} | {k:obj.get(k) for k in ('cliSessionId','cwd','title','isArchived','lastActivityAt','createdAt')}
    except (ValueError, OSError):
        return {}


def content(value):
    if isinstance(value, str):
        return value.strip()
    return '\n'.join(str(x.get('text') or '') for x in value or []
                     if isinstance(x, dict) and x.get('type') in ('text','input_text','output_text')).strip()


def parse_line(line, kind):
    if kind == 'claude':
        if line.get('type') not in ('user','assistant') or line.get('isMeta') or line.get('isSidechain'):
            return
        text = content(line.get('message',{}).get('content'))
        if text and not text.startswith(('<system-reminder>', '<local-command-', '<command-name>', '<task-notification>')):
            return line['type'], text
    elif line.get('type') == 'event_msg':
        ev = line.get('payload',{})
        if ev.get('type')=='item_completed':
            item=ev.get('item',{})
            role={'UserMessage':'user','AgentMessage':'assistant'}.get(item.get('type'))
            if role:
                body='\n'.join(str(c.get('text') or '') for c in item.get('content',[]) if isinstance(c,dict))
                if body.strip():
                    return role,body.strip()
        role = {'user_message':'user','agent_message':'assistant'}.get(ev.get('type'))
        if role and ev.get('message'):
            return role, ev['message']


@lru_cache(maxsize=2000)
def head(file, kind):
    path = title = ''
    with file.open('rb') as stream:
        for line in stream.read(256 * 1024).splitlines():
            try:
                obj = json.loads(line)
            except ValueError:
                continue
            path = path or obj.get('cwd') or (obj.get('payload') or {}).get('cwd')
            msg = parse_line(obj, kind)
            if msg and msg[0]=='user':
                title = msg[1][:110]
                if path:
                    break
    return path, title


def backwards(file, end):
    # Bounded backwards scan. Carry incomplete lines across chunk boundaries.
    with file.open('rb') as stream:
        pos = min(end, file.stat().st_size) if end else file.stat().st_size
        tail = b''
        oversized = False
        while pos:
            n = min(pos, 512*1024)
            pos -= n
            stream.seek(pos)
            block = stream.read(n)
            parts = block.split(b'\n')
            start = pos+n
            if len(parts) > 1:
                for i in range(len(parts)-1,0,-1):
                    data = parts[i]
                    start -= len(data)
                    if i==len(parts)-1:
                        data = b'' if oversized else data+tail
                    if data:
                        yield start, data
                    start -= 1
                tail = parts[0]
                oversized = False
            else:
                if not oversized:
                    tail = block + tail
                    if len(tail)>16*1024*1024:
                        oversized=True
                        tail=b''
        if tail and not oversized:
            yield 0, tail


def messages(ref, cursor=0, limit=32):
    kind, file, db, sid = ref
    result = []
    if db:
        with connect(db) as con:
            rows = con.execute("""SELECT rollout_ordinal,item_json FROM thread_items
                WHERE thread_id=? AND item_type IN ('userMessage','agentMessage')
                AND rollout_ordinal<? ORDER BY rollout_ordinal DESC LIMIT ?""",
                (sid, cursor or 2**62, limit+1)).fetchall()
        if rows:
            for row in rows[:limit]:
                item = json.loads(row[1])
                user = item['type']=='userMessage'
                text = content(item.get('content')) if user else item.get('text')
                if text:
                    result.append(['user' if user else 'assistant', text])
            return result[::-1], rows[limit-1][0] if len(rows)>limit else 0
    if file and file.is_file():
        for offset, line in backwards(file, cursor):
            if kind=='claude' and b'"message"' not in line:
                continue
            try:
                msg = parse_line(json.loads(line),kind)
            except (ValueError,AttributeError):
                continue
            if msg:
                result.append(msg)
                if len(result)>=limit:
                    return result[::-1], offset
    return result[::-1], 0


def read_projects(con):
    """Map an account's project IDs to portable project definitions, including empty projects."""
    tables={r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not {'projects','project_roots'} <= tables:return {}
    roots=defaultdict(list)
    for pid,path in con.execute('SELECT project_id,path FROM project_roots ORDER BY position'):
        roots[pid].append(path_name(path))
    out={}
    for pid,name,meta in con.execute('SELECT id,name,metadata FROM projects ORDER BY position'):
        # Unrelated rootless projects may share a display name. Only match an explicit copy.
        origin=(json.loads(meta or '{}') or {}).get('relayOrigin',pid) if not roots[pid] else None
        gid=key(('project',name,sorted(roots[pid]),origin))
        out[pid]=dict(id=gid,name=name,roots=roots[pid],origin=origin)
    return out


def catalog(home):
    db=database(home,'state')
    if not db:return {}
    with connect(db) as con:return read_projects(con)


def fork_source(meta):
    if not isinstance(meta,dict):
        return ''
    for k in ('forked_from_id','forkedFromId','forkedFromSessionId','parentSessionId','forkedFrom'):
        value=meta.get(k)
        if isinstance(value,dict):
            value=value.get('sessionId') or value.get('session_id') or value.get('id')
        if isinstance(value,str) and UUID.fullmatch(value):
            return value
    return ''


@lru_cache(maxsize=5000)
def lineage(path,kind,sid,mtime):
    # Only provider metadata can identify a fork. Message UUIDs are not session IDs.
    try:
        with path.open('rb') as f:
            if kind=='codex':
                if path.suffix=='.zst':
                    from codex_sync import unpack
                    class Header:
                        data=b''
                        def write(self,chunk):
                            self.data+=chunk
                            if b'\n' in chunk or len(self.data)>=1024*1024:
                                raise StopIteration
                    out=Header()
                    try:unpack(f,out)
                    except StopIteration:pass
                    raw=out.data.split(b'\n',1)[0]
                else:
                    raw=f.readline(1024*1024)
                if b'forked' not in raw:return ''
                entry=json.loads(raw)
                meta=entry.get('payload') or {}
                if entry.get('type')=='session_meta' and meta.get('id')==sid:
                    return fork_source(meta)
            else:
                for line in f.read(65536).splitlines()[:32]:
                    if b'forked' not in line and b'parentSessionId' not in line:continue
                    obj=json.loads(line)
                    if obj.get('sessionId',sid)!=sid:continue
                    if source:=fork_source(obj):return source
    except (ValueError,OSError,KeyError,AttributeError):
        pass
    return ''


def skill_files(folder):
    if not folder.is_dir() or folder.is_symlink() or os.path.isjunction(folder):return
    for base,children,names in os.walk(folder):
        root=Path(base)
        children[:]=[d for d in children if d not in ('.git','node_modules','.venv','__pycache__')
                     and not (root/d).is_symlink() and not os.path.isjunction(root/d)]
        if not any(n.casefold()=='skill.md' for n in names):continue
        # A skill is one local document set. Only Markdown below this manifest belongs to it.
        children.clear()
        for directory,sub,docs in os.walk(root):
            sub[:]=[d for d in sub if d not in ('.git','node_modules','.venv','__pycache__')
                    and not (Path(directory)/d).is_symlink() and not os.path.isjunction(Path(directory)/d)]
            for doc in docs:
                if doc.lower().endswith('.md'):yield root,Path(directory)/doc


class Library:
    def __init__(self, profiles, claude, report=None):
        self.chats, self.refs, self.projects, self.notes = {}, {}, {}, {}
        self.catalogs, self.members, self.parents = {}, {}, {}
        self.unassigned,self.incomplete,self.empty_threads=set(),set(),set()
        self.files, self.issues, self.counts = {}, [], defaultdict(int)
        if report:report('claude')
        if claude is not None:self.claude(claude, profiles)
        total=sum(p['kind']=='codex' for p in profiles)
        done=0
        for p in profiles:
            if p['kind']=='codex':
                if report:report('codex',done,total)
                done+=1
                try:
                    self.codex(p)
                except (sqlite3.Error, OSError, ValueError) as exc:
                    self.issues.append(f"{p['label']} 索引读取不完整 · {exc}")
        if report:report('projects')
        for project in self.projects.values():
            base = Path(project['path'])
            if not project['virtual'] and base.drive and not base.drive.startswith('\\\\') and base.is_dir():
                for sub in ['AGENTS.md','AGENTS.override.md','CLAUDE.md','.claude/CLAUDE.md','CLAUDE.local.md']:
                    self.note(base/sub,project['id'],'codex' if 'AGENTS' in sub else 'claude','项目根目录')

    def project(self, path, virtual=False):
        path = path_name(path)
        pid = key(path)
        if pid not in self.projects:
            self.projects[pid] = dict(id=pid, name=Path(path).name or path, path=path, virtual=virtual,
                                      count=0, notes=0, updated=0)
        return self.projects[pid]

    def note(self, file, pid, kind, origin, category=None, skill=''):
        if not file.is_file() or file.is_symlink():
            return
        nid = key(file)
        if nid in self.files:
            return
        if not category:
            if file.name.casefold() in ('agent.md','agents.md','agents.override.md'):
                category='agents'
            elif pid:category='project'
            elif file.name.casefold() in ('memory.md','memory_summary.md'):category='default'
            else:category='global'
        self.files[nid] = file
        self.notes[nid] = dict(id=nid, name=file.name, project=pid, kind=kind, origin=origin,category=category,skill=skill,
                               path=str(file), size=file.stat().st_size, updated=int(file.stat().st_mtime))
        if pid:
            self.projects[pid]['notes'] += 1

    def explore(self,profiles,user):
        """Extra browsing metadata stays out of sync plans and inherited project instructions."""
        for cid,(kind,file,_,sid) in self.refs.items():
            parent=self.parents.get(cid)
            if not parent and file:
                try:
                    if kind=='codex' and not file.is_file():file=file.with_suffix('.jsonl.zst')
                    if file.is_symlink() or not file.is_file():continue
                    parent=lineage(file,kind,sid,file.stat().st_mtime_ns)
                except OSError:
                    continue
            if parent and parent!=sid:
                row=self.chats[cid]
                row['parent']=key(row['account']+':'+parent)

        def skills(folder,kind,label,pid=''):
            try:
                for root,doc in skill_files(folder):
                    self.note(doc,pid,kind,label,'skills',root.name)
            except OSError:
                self.issues.append(f'{label} 的部分 Skill 文档暂不可读')

        skills(user/'.claude/skills','claude','Claude 全局')
        skills(user/'.agents/skills','codex','本机技能')
        for profile in profiles:
            if profile['kind']!='codex':continue
            home=profile['home']
            self.note(home/'AGENT.md','','codex',profile['label'])
            skills(home/'skills','codex',profile['label'])
            for cache in (home/'plugins/cache').glob('*/*/*/skills'):
                skills(cache,'codex',profile['label']+' · '+cache.parents[1].name+' '+cache.parent.name)
        for pid,project in self.projects.items():
            base=Path(project['path'])
            if project['virtual'] or not base.drive or base.drive.startswith('\\') or not base.is_dir():continue
            self.note(base/'AGENT.md',pid,'codex','项目根目录')
            for file in (base/'.claude/rules').rglob('*.md'):
                self.note(file,pid,'claude','项目规则')
            for sub in ('.agents','.claude','.codex'):
                skills(base/sub/'skills','claude' if sub=='.claude' else 'codex','项目技能',pid)

    def add(self, kind, profile, sid, cwd, title, stamp, created, file, db=None, virtual=False):
        cid = key(profile+':'+sid)
        if cid in self.refs:
            return
        project = self.project(cwd,virtual)
        project['count'] += 1
        project['updated'] = max(project['updated'], stamp)
        name = ' '.join((title or '').split())[:180] or '未命名会话 · '+sid[:8]
        self.chats[cid] = dict(id=cid,kind=kind,account=profile,project=project['id'],
                               title=name,updated=int(stamp),created=int(created))
        self.refs[cid] = kind,file,db,sid
        self.counts[profile] += 1

    def claude(self, root, profiles):
        best, archived = {}, set()
        for p in profiles:
            if p['kind']!='claude':
                continue
            for file in (p['dir']/'claude-code-sessions').glob('*/*/local_*.json'):
                try:
                    obj = pointer(file,file.stat().st_mtime_ns)
                except OSError:
                    continue
                sid = obj.get('cliSessionId')
                if obj.get('isArchived'):
                    archived.add(sid)
                elif sid and (obj.get('lastActivityAt') or 0) >= (best.get(sid,{}).get('lastActivityAt') or 0):
                    best[sid] = obj
        self.note(root/'CLAUDE.md','','claude','Claude 全局')
        for note in (root/'rules').rglob('*.md'):
            self.note(note,'','claude','Claude 全局规则')
        for folder in (root/'projects').glob('*'):
            if not folder.is_dir():
                continue
            paths = {}
            for f in folder.glob('*.jsonl'):
                if not UUID.fullmatch(f.stem):
                    continue
                obj = best.get(f.stem,{})
                try:
                    path, title = (obj['cwd'],obj.get('title')) if obj.get('cwd') else head(f,'claude')
                    if path:
                        paths[path_name(path).casefold()]=path
                    if not obj and f.stem in archived:
                        continue
                    stats = f.stat()
                    self.add('claude','claude',f.stem,path or folder.name,title,
                             max(stats.st_mtime,(obj.get('lastActivityAt') or 0)/1000),
                             (obj.get('createdAt') or stats.st_ctime*1000)/1000,f,virtual=not path)
                    if parent:=fork_source(obj):self.parents[key('claude:'+f.stem)]=parent
                except (ValueError,OSError,TypeError):
                    self.issues.append(f'有一条 Claude 记录暂不可读 · {f.stem[:8]}')
            for file in (folder/'memory').rglob('*.md'):
                # A lossy project slug may refer to several real folders. Never guess.
                project = self.project(next(iter(paths.values()))) if len(paths)==1 else self.project(folder.name,True)
                self.note(file,project['id'],'claude','Claude 自动记忆')

    def codex(self,p):
        home = p['home']
        for sub in ['AGENTS.md','AGENTS.override.md','memories/MEMORY.md','memories/memory_summary.md']:
            self.note(home/sub,'','codex',p['label'])
        for f in (home/'memories'/'extensions').glob('*/notes/*.md'):
            self.note(f,'','codex',p['label'])
        state, history = database(home,'state'), database(home,'thread_history')
        readable = set()
        empty = set()
        if history:
            with connect(history) as con:
                readable = {row[0] for row in con.execute(
                    "SELECT DISTINCT thread_id FROM thread_items WHERE item_type='userMessage'")}
                if con.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('thread_history_projection_state','thread_turns')").fetchone()[0]==2:
                    empty={r[0] for r in con.execute('''SELECT thread_id FROM thread_history_projection_state h
                        WHERE NOT EXISTS(SELECT 1 FROM thread_turns t WHERE t.thread_id=h.thread_id)
                          AND NOT EXISTS(SELECT 1 FROM thread_items i WHERE i.thread_id=h.thread_id)''')}
        from project_links import Projects
        known = set()
        projects=Projects(home,{}) if not state else None
        if projects:self.catalogs[p['id']]=projects.catalog
        if state:
            with connect(state) as con:
                tables = {x[0] for x in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                projects=Projects(home,read_projects(con))
                catalog=self.catalogs[p['id']]=projects.catalog
                for spec in catalog.values():
                    for path in spec['roots']:self.project(path)
                if 'threads' in tables:
                    cols = {r[1] for r in con.execute("PRAGMA table_info(threads)")}
                    fields = [s for s in 'id cwd title name updated_at created_at archived source rollout_path agent_role project_id forked_from_id tokens_used history_mode'.split() if s in cols]
                    for row in con.execute('SELECT '+','.join(fields)+' FROM threads'):
                        r = dict(row)
                        known.add(r['id'])
                        if r.get('archived') or 'subagent' in str(r.get('source')) or r.get('agent_role'):
                            continue
                        f = Path(path_name(r.get('rollout_path') or '.'))
                        if not f.is_relative_to(home/'sessions'):
                            f = None
                        self.add('codex',p['id'],r['id'],r.get('cwd') or 'Codex',r.get('name') or r.get('title'),
                                 r.get('updated_at') or 0,r.get('created_at') or 0,f,history,not r.get('cwd'))
                        cid=key(p['id']+':'+r['id'])
                        if parent:=fork_source(r):self.parents[cid]=parent
                        if r['id'] in empty and r.get('history_mode')=='paginated' and r.get('tokens_used')==0:
                            self.empty_threads.add(cid)
                        projects.bind(self,p['id'],r['id'],r.get('cwd'),r.get('project_id'))
                        if not (f and f.is_file()) and r['id'] not in readable:
                            self.chats[key(p['id']+':'+r['id'])]['missing']=True
        for f in (home/'sessions').glob('*/*/*/rollout-*.jsonl'):
            sid = f.stem[-36:]
            if sid in known or not UUID.fullmatch(sid):
                continue
            with f.open('rb') as stream:
                try:
                    meta = json.loads(stream.readline(1024*1024))['payload']
                except (ValueError,KeyError):
                    continue
            if 'subagent' in str(meta.get('source')):
                continue
            path,title = head(f,'codex')
            self.add('codex',p['id'],sid,path or 'Codex',title,f.stat().st_mtime,f.stat().st_ctime,
                     f,history,not path)
            projects.bind(self,p['id'],sid,path)
