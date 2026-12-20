"""PowerShell session-index fixtures. Never invoke launch, install or live accounts."""
import ctypes as ct
from ctypes import wintypes as wt
import json
import os
import subprocess as sp
import sys
import uuid
from contextlib import contextmanager
from pathlib import Path

from fixtures import sandbox


def put(file,payload):
    file.parent.mkdir(exist_ok=True,parents=True)
    file.write_text(json.dumps(payload,ensure_ascii=False),'utf8')


def read(file):
    return json.loads(file.read_text('utf-8-sig'))


def run(root,relay):
    desk=relay.desk
    home=desk.OLD
    projects=desk.USER/'.claude'/'projects'
    assert home.resolve().is_relative_to(root) and projects.resolve().is_relative_to(root)
    env=dict(os.environ,CLAUDEMULTI_HOME=str(home),CLAUDE_CONFIG_DIR=str(projects.parent))
    script=root/'ClaudeFixture.ps1'
    lock='Local\\Relay.Fixture.'+uuid.uuid4().hex
    source=desk.CLAUDE_SCRIPT.read_text('utf-8-sig')
    assert 'Local\\ClaudeMulti.Sync' in source
    # Use a fixture-only lock name. No contention with an installed version.
    source=source.replace('Local\\ClaudeMulti.Sync',lock).replace('WaitOne(120000)','WaitOne(175)')
    script.write_text(source,'utf-8-sig')
    ps=[str(desk.PS),'-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned']
    def command(*args,failed=False):
        assert args in [('sync',),('sync','-DryRun'),('undo',)]
        proc=sp.run(ps+['-File',str(script),*args],cwd=root,env=env,timeout=35,
                    stdin=sp.DEVNULL,capture_output=True,creationflags=sp.CREATE_NO_WINDOW)
        output=(proc.stdout+proc.stderr).decode('utf-8-sig','replace')
        assert bool(proc.returncode)==failed,(args,output[-450:])
        return output

    @contextmanager
    def held():
        k=ct.WinDLL('kernel32',use_last_error=True)
        k.CreateMutexW.argtypes=(ct.c_void_p,wt.BOOL,wt.LPCWSTR)
        k.CreateMutexW.restype=wt.HANDLE
        k.ReleaseMutex.argtypes=k.CloseHandle.argtypes=(wt.HANDLE,)
        handle=k.CreateMutexW(None,True,lock)
        assert handle and ct.get_last_error()!=183
        try:yield
        finally:
            assert k.ReleaseMutex(handle)
            k.CloseHandle(handle)

    dirs=[root/('配置 '+str(i)) for i in (1,2,3)]
    accounts=[str(uuid.uuid4()) for _ in dirs]
    config=dict(profiles=[dict(name=str(i+1),label='测试 '+str(i+1),isDefault=False,dataDir=str(d))
                          for i,d in enumerate(dirs)])
    def snapshot():
        return {f:f.read_bytes() for d in [*dirs,home,projects] if d.exists() for f in d.rglob('*') if f.is_file()}
    command('sync','-DryRun')
    assert not home.exists(),'Preview created a profile configuration'
    put(desk.CONFIG,config)
    a,b,c=[d/'claude-code-sessions'/acct/str(uuid.uuid4()) for d,acct in zip(dirs,accounts)]
    for file,acct in zip(dirs[:2],accounts):
        put(file/'config.json',dict(lastKnownAccountUuid=acct,untouched='example'))
    def entry(folder,name,last,cli=None,archive=False,local=True):
        sid=cli or str(uuid.uuid4())
        if local:put(projects/'demo'/(sid+'.jsonl'),dict(type='test'))
        f=folder/('local_'+name+'.json')
        put(f,dict(cliSessionId=sid,title=name+' · '+str(last),lastActivityAt=last,
                   isArchived=archive,bridgeSessionIds=[folder.name],data={'unicode':'试用'}))
        return f
    alpha=entry(a,'alpha',100)
    beta=entry(b,'beta',210)
    shared=entry(a,'shared',130)
    old=entry(b,'shared',20,read(shared)['cliSessionId'],archive=True)
    oldbytes=old.read_bytes()
    entry(a,'archived',150,archive=True)
    entry(a,'remote',200,local=False)
    left=entry(a,'collision',450)
    right=entry(b,'collision',22)
    rightbytes=right.read_bytes()
    manual=entry(a,'manual',321)
    put(home/'relay-manual.json',{read(manual)['cliSessionId']:True})
    baseline=snapshot()
    info=command('sync','-DryRun')
    assert snapshot()==baseline and '跳过' in info
    print('PASS · first preview and configured preview write no profiles, sessions, or backups')

    with held():
        assert '尚未结束' in command('sync',failed=True)
    assert snapshot()==baseline
    result=command('sync')
    assert '完成' in result and not c.exists(),result
    assert not (b/manual.name).exists() and manual.read_bytes()==baseline[manual]
    print('PASS · automatic native sync excludes explicitly scoped cross-platform transfers')
    assert read(a/beta.name)['bridgeSessionIds']==[] and read(b/alpha.name)['bridgeSessionIds']==[]
    assert read(old)['isArchived'] and read(old)['lastActivityAt']==130
    assert read(old)['bridgeSessionIds']==[b.name]
    assert not (b/'local_archived.json').exists() and not (b/'local_remote.json').exists()
    assert right.read_bytes()==rightbytes and left.read_bytes()==baseline[left],'Conflicting identities were overwritten'
    assert all((d/'config.json').read_bytes()==baseline[d/'config.json'] for d in dirs[:2])
    print('PASS · add and update, archive state, account-bound fields, offline, missing transcripts, collisions')
    manifest=next(desk.BACKUPS.glob('*/manifest.json'))
    packet=read(manifest)
    update=next(row for row in packet['items'] if row['action']=='update' and row['path']==str(old))
    backup=Path(update['backup'])
    assert backup.resolve().is_relative_to(root)
    before=snapshot()
    with held():
        assert '尚未结束' in command('undo',failed=True)
    assert before==snapshot()
    print('PASS · lock excludes overlapping sync and undo')
    put(backup,{'bad':'different document'})
    before=snapshot()
    assert '备份' in command('undo',failed=True)
    assert before==snapshot(),'Rollback changed files before validating every backup'
    backup.write_bytes(oldbytes)
    print('PASS · altered backup rejected before any session changes')
    edited=b/alpha.name
    saved=edited.stat()
    put(edited,{**read(edited),'title':'用户续写'})
    os.utime(edited,ns=(saved.st_atime_ns,saved.st_mtime_ns))
    result=command('undo')
    assert edited.exists() and read(edited)['title']=='用户续写',result
    assert not (a/beta.name).exists() and old.read_bytes()==oldbytes
    assert old.read_bytes()==baseline[old]
    assert not list(desk.BACKUPS.glob('*/manifest.json'))
    assert '没有可撤销' in command('undo')
    print('PASS · unchanged copies rolled back · exact backup restored · changed copy retained at same timestamp')
    before=snapshot()
    command('sync')
    assert not (a/beta.name).exists(),'Undo was silently reversed by the next sync'
    assert all((d/'config.json').read_bytes()==before[d/'config.json'] for d in dirs[:2])
    print('PASS · deleted and undone entries stay absent on sync · configuration unchanged')
    start=entry(b,'first',440)
    finish=entry(a,'last',430)
    # Simulate a target becoming unavailable at the last step, never block a user file.
    marker=b/finish.name
    marker.mkdir()
    problem=command('sync',failed=True)
    assert '已写入 1 项' in problem,problem
    assert not list(root.rglob('.relay-*.tmp'))
    assert (b/finish.name).is_dir() and not any(marker.iterdir())
    if (a/start.name).exists():
        history=sorted(desk.BACKUPS.glob('*/manifest.json'))
        assert history and any(row['path']==str(a/start.name) for row in read(history[-1])['items'])
        command('undo')
    assert not (a/start.name).exists()
    marker.rmdir()
    command('sync')
    assert not (a/start.name).exists() and (b/finish.name).is_file()
    print('PASS · failure midway leaves no untracked additions')


if __name__=='__main__':
    if sys.argv[1:]!=['--fixture']:raise SystemExit('Use --fixture for temporary profiles only')
    with sandbox() as (root,app,_):run(root,app)
