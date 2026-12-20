"""Exercise the installed local Codex app-server on disposable synthetic profiles only."""
import sys
import json
import uuid
import sqlite3
from pathlib import Path
from contextlib import closing
from unittest.mock import patch

from fixtures import sandbox, profile, rollout, message, append


def create(rpc,name,*paths):
    return rpc('project/create',name=name,roots=[dict(path=str(p)) for p in paths],
               idempotencyKey=str(uuid.uuid4()),metadata={})['project']['id']


def run(root,relay,items):
    desk,cx=relay.desk,relay.cx
    cli=desk.codex_exe(cli=True)
    side=cx.links_ui
    src=profile(root,items,'原账号')
    dst=profile(root,items,'目标账号')
    folder=root/'春季设计 界面'
    sibling=root/'图形'
    folder.mkdir()
    sibling.mkdir()
    old_config={a['id']:(a['home']/'config.toml').read_bytes() for a in items}
    def request(op,**args):
        return relay.api(dict(op=op,**args))

    def preview(**flags):
        return request('projectPreview',source=src['id'],target=dst['id'],**flags)

    def select(view,name):
        return next(g for g in view['projects'] if g['name']==name)

    def begin(view,chosen,**flags):
        return request('projectBegin',token=view['token'],selected=[g['id'] for g in chosen],expandProjects=True,**flags)['total']

    def apply(view,chosen,**flags):
        count=begin(view,chosen,**flags)
        assert count>0
        results=[request('projectStep',token=view['token'],remaining=j) for j in range(count,0,-1)]
        errors=[e for r in results for e in r['errors']]
        assert not errors,errors
        assert all(r['ok'] and r['desktop'] for r in results[-1].get('reports',[]))
        return results

    def protected():
        for a in items:
            assert not (a['home']/'auth.json').exists()
            if a['id'] in old_config:assert (a['home']/'config.toml').read_bytes()==old_config[a['id']]
            with closing(sqlite3.connect(a['home']/side.DB)) as db:
                saved=db.execute("SELECT value FROM settings WHERE scope='global' AND key='unrelated'").fetchone()
                assert json.loads(saved[0])==dict(fixture=a['id'].split('-')[1])
        for sid,path in sources.items():
            assert path.is_file() and cx.checksum(path)==original[sid]
        assert cx.checksum(guard_file)==guard_digest

    sources={}
    title='光学 · 联合工作区'
    with cx.server(src,cli) as rpc:
        source_pid=create(rpc,title,folder,sibling)
        for i in range(2):
            sid,path=rollout(src,folder if not i else sibling,i,parent=next(iter(sources),None))
            cx.index(rpc,sid,path,'合成会话 '+str(i),lambda:cx.set_project(rpc,src,sid,source_pid),register=True)
            sources[sid]=path
        create(rpc,'真正的空项目',root)
        loose_id,loose_file=rollout(src,folder,30)
        cx.index(rpc,loose_id,loose_file,'源账号的独立会话',register=True)
    with side.edit(src['home']) as f:f[side.LOOSE]=[loose_id]
    with cx.server(dst,cli) as rpc:
        guard_id,guard_file=rollout(dst,folder,40)
        cx.index(rpc,guard_id,guard_file,'只属于目标的会话',register=True)
    with side.edit(dst['home']) as f:f[side.LOOSE]=[guard_id]
    guard_digest=cx.checksum(guard_file)
    original={sid:cx.checksum(path) for sid,path in sources.items()}

    first=preview()
    target=select(first,title)
    assert not first['warnings'] and (target['create'],target['copy'])==(1,2),first['warnings']
    assert select(first,'真正的空项目')['create']==1
    assert any(g.get('unassigned') and g['copy']==1 for g in first['projects'])
    result=apply(first,[target])[-1]
    assert result['done']==2 and result['reports'][0]['verified']==2
    meta=cx.metadata(dst)
    assert set(meta)=={guard_id,*sources}
    pid=meta[next(iter(sources))]['project_id']
    assert pid and pid!=source_pid and all(meta[sid]['project_id']==pid for sid in sources)
    assert not meta[guard_id]['project_id']
    fields=side.read(dst['home'])
    assert fields[side.ORDER]==[pid] and set(fields[side.THREADS][pid]['threadIds'])==set(sources)
    assert all(fields[side.ASSIGN][sid]['projectId']==pid for sid in sources)
    assert fields[side.LOOSE]==[guard_id]
    assert [Path(v) for v in fields[side.PROJECTS][pid]['rootPaths']]==[folder,sibling]
    with cx.server(dst,cli) as rpc:
        for sid in sources:
            turns=rpc('thread/turns/list',threadId=sid,limit=1)['data']
            assert turns and '图形方案' in json.dumps(turns,ensure_ascii=False)
    repeated=select(preview(),title)
    assert not any(repeated[k] for k in ['copy','attach','create','issues']),repeated
    protected()
    print('PASS · native resume · two roots · separate desktop IDs · project order · read turns · no duplicate')

    last=request('codexPreview',target=dst['id'],undoOnly=True)
    assert last['last'] and not last['locked']
    request('codexUndo',target=dst['id'],batch=last['last'])
    assert all(cx.metadata(dst)[sid]['archived'] for sid in sources)
    assert pid not in side.read(dst['home'])[side.ORDER]
    assert pid not in cx.catalog(dst['home'])
    assert not request('codexPreview',target=dst['id'],undoOnly=True)['last']
    protected()
    print('PASS · undo targets its own batch · archives only the two copies · unrelated history preserved')

    # No implicit unarchiving or silently empty replacement project.
    normal=preview()
    plan=select(normal,title)
    assert not plan['create'] and not plan['copy'] and not plan.get('restore'),plan
    assert normal.get('recoverable')==2
    assert select(normal,'真正的空项目')['create']==1
    # The same UI must not offer to undo a manual archive, override an
    # explicit destination preference or trust an older unverified batch.
    sample=next(iter(sources))
    row=cx.metadata(dst)[sample]
    batch=cx.batches()
    entry=cx.recovery_entries(batch,src,dst)[sample]
    fields=side.read(dst['home'])
    current=sources[sample]
    verify=lambda r=row,f=fields,s=current:cx.can_recover(src,dst,sample,entry,r,s,f)
    assert verify()
    assert not verify(dict(row,updated_at_ms=row['updated_at_ms']+1))
    assert not verify(dict(row,archived=False))
    assert not verify(f={**fields,side.HOSTS:{sample:'remote'}})
    assert not verify(f={**fields,side.LOOSE:[sample]})
    assert not verify(f={**fields,side.ASSIGN:{sample:{'projectKind':'local','projectId':'other'}}})
    no_receipt=[dict(b,items=[{k:v for k,v in e.items() if k!='archivedByRelay'} for e in b['items']]) for b in batch]
    assert not cx.recovery_entries(no_receipt,src,dst)
    with patch.object(cx,'batches',return_value=no_receipt):
        blocked=preview(restoreUndone=True)
        assert not blocked['recoverable'] and not select(blocked,title).get('restore')
    assert not cx.recovery_entries(batch,dst,src)
    print('PASS · unverified old receipt, foreign archive, explicit override and remote host all protected')
    flagged=preview(restoreUndone=True)
    chosen=select(flagged,title)
    assert chosen.get('restore')==2 and chosen['create']==1
    try:begin(flagged,[chosen])
    except ValueError:pass
    else:raise AssertionError('Restore must be explicitly confirmed again at execution')
    assert all(cx.metadata(dst)[sid]['archived'] for sid in sources)
    result=apply(flagged,[chosen],restoreUndone=True)[-1]
    assert result.get('restored')==2 and result['reports'][0]['verified']==2,result
    assert set(cx.metadata(dst))=={guard_id,*sources}
    check=side.read(dst['home'])
    assert all(not cx.metadata(dst)[sid]['archived'] and sid in check[side.ASSIGN] for sid in sources)
    protected()
    print('PASS · explicit undo recovery only · reuses IDs · project restored · no empty duplicate')


    # A user can cancel at the boundary between groups. A second preview
    # from another dashboard must not destroy the in-flight receipt.
    more=root/'草图'
    more.mkdir()
    ids={}
    name='分组停止'
    with cx.server(src,cli) as rpc:
        pid2=create(rpc,name,more)
        for i in range(13):
            sid,path=rollout(src,more,60+i)
            cx.index(rpc,sid,path,'分组停止 '+str(i),lambda:cx.set_project(rpc,src,sid,pid2),register=True)
            ids[sid]=path
    view=preview()
    total=begin(view,[select(view,name)])
    assert total==2
    partial=request('projectStep',token=view['token'],remaining=total)
    assert not partial['errors'] and partial['done']==7,partial
    written=set(cx.metadata(dst))&ids.keys()
    assert len(written)==7
    other=preview()
    assert select(other,name)['copy']==6
    stopped=request('projectStop',token=view['token'],remaining=1)
    assert not stopped['errors'],stopped
    report=stopped['reports'][0]
    assert report['verified']==report['expected']==7 and report['ok'],report
    try:request('projectStep',token=view['token'],remaining=1)
    except ValueError:pass
    else:raise AssertionError('A stopped batch kept writing')
    assert written==set(cx.metadata(dst))&ids.keys()
    again=preview()
    assert select(again,name)['copy']==6
    assert apply(again,[select(again,name)])[-1]['reports'][0]['verified']==6
    assert all(cx.metadata(dst)[sid]['project_id'] for sid in ids)
    protected()
    print('PASS · stop after 7 · second dashboard preview · verified only finished groups · resume remaining 6')

if __name__=='__main__':
    if sys.argv[1:]!=['--native']:raise SystemExit('Use --native to run the local app-server in temporary test directories.')
    with sandbox(native=True) as paths:run(*paths)
