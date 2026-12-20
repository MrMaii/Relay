"""Verify a three-way project union against the installed CLI using only invented content."""
import sys
import uuid
from pathlib import Path
from fixtures import sandbox, profile, rollout, append, message


def run(root,relay,items):
    cx=relay.cx
    cli=relay.desk.codex_exe(cli=True)
    side=cx.links_ui
    folder=root/'共同工作区'
    folder.mkdir()
    outside=profile(root,items,'隐藏')
    outside['hidden']=True
    team=[profile(root,items,'账号 '+str(i)) for i in range(3)]
    name='多账号项目'
    source={}
    original={}
    for i,actor in enumerate(team):
        with cx.server(actor,cli) as rpc:
            pid=rpc('project/create',name=name,roots=[dict(path=str(folder))],
                idempotencyKey=str(uuid.uuid4()),metadata={})['project']['id']
            sid,file=rollout(actor,folder,i)
            cx.index(rpc,sid,file,'各自的草图 '+str(i),lambda:cx.set_project(rpc,actor,sid,pid),register=True)
        source[actor['id']]=sid
        original[sid]=(file,cx.checksum(file))
        side.publish(actor['home'],pid,dict(name=name,roots=[str(folder)]),{},lambda:None,sid)

    def request(op,**kwargs):
        return relay.api(dict(op=op,**kwargs))
    def preview(**kwargs):
        return request('projectPreview',**kwargs)
    def project(plan):
        assert not plan['warnings'],plan['warnings']
        return next(g for g in plan['projects'] if g['name']==name)
    def apply(plan):
        task=project(plan)
        assert not task['issues'],task
        token=plan['token']
        total=request('projectBegin',token=token,selected=[task['id']])['total']
        output=[]
        for index in range(total,0,-1):
            part=request('projectStep',token=token,remaining=index)
            output.append(part)
        assert not any(p['errors'] for p in output),[p['errors'] for p in output]
        assert all(r['ok'] and r['desktop'] for r in output[-1]['reports'])
        return output
    def check(count):
        for a in team:
            d=cx.metadata(a)
            names=cx.catalog(a['home'])
            active={sid for sid,row in d.items() if not row['archived']}
            assert len(active)==count and len(names)==1
            pid=next(iter(names))
            fields=side.read(a['home'])
            assert fields[side.ORDER]==[pid]
            assert set(fields[side.ASSIGN])==active
            assert all(d[sid]['project_id']==pid and fields[side.ASSIGN][sid]['projectId']==pid for sid in active)
            assert not (a['home']/'auth.json').exists()
        assert cx.metadata(outside)=={} and side.read(outside['home'])[side.ORDER]==[]

    pre=preview()
    assert len(pre['accounts'])==3 and project(pre)['copy']==6
    assert len(preview(includeHidden=True)['accounts'])==4
    first=preview()
    out=apply(first)
    assert sum(p['done'] for p in out)==6
    check(3)
    repeat=preview()
    equal=project(repeat)
    assert not any(equal[k] for k in ['copy','attach','create','issues']),equal
    assert repeat['last']==first['token']
    print('PASS · each of three accounts contributed a different conversation · six copies · no duplicates · hidden untouched')

    a=team[0]
    sid=source[a['id']]
    file,_=original[sid]
    append(file,message(22))
    original[sid]=(file,cx.checksum(file))
    more=preview()
    update=project(more)
    assert update['copy']==2 and not update['issues'],update
    assert sum(p['done'] for p in apply(more))==2
    check(3)
    assert not project(preview())['issues']
    for b in team:
        f=Path(cx.metadata(b)[sid]['rollout_path'])
        assert cx.prefix(file,f)
    request('undoUnified',run=more['token'])
    assert preview()['last']==first['token']
    check(3)
    assert project(preview())['copy']==2
    print('PASS · one source advances · both other accounts updated · undo removed only those updates')

    # A user continues a copy before undo. It must remain active; all
    # untouched copies are reverted, including on other destinations.
    edited=Path(cx.metadata(team[2])[sid]['rollout_path'])
    append(edited,message(28))
    newhash=cx.checksum(edited)
    request('undoUnified',run=first['token'])
    for i,actor in enumerate(team):
        active={k for k,v in cx.metadata(actor).items() if not v['archived']}
        expected={source[actor['id']]}
        if i==2:expected.add(sid)
        assert active==expected,(i,len(active))
        assert set(side.read(actor['home'])[side.ASSIGN])==expected
    assert all(cx.checksum(f)==sha for f,sha in original.values())
    assert cx.checksum(edited)==newhash
    print('PASS · unified undo preserves each original, a newly continued copy and all original project bindings')


if __name__=='__main__':
    if sys.argv[1:]!=['--native']:raise SystemExit('Use --native to run the local app-server in temporary test directories.')
    with sandbox(native=True) as paths:run(*paths)
