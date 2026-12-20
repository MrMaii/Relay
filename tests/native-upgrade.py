"""Start with a CLI-only profile. Initialize a synthetic desktop and repair its sidebar."""
import sqlite3
import sys
import uuid
from contextlib import closing

from fixtures import sandbox, profile, rollout


def run(root,relay,items):
    cx=relay.cx
    side=cx.links_ui
    cli=relay.desk.codex_exe(cli=True)
    src=profile(root,items,'原型')
    dst=profile(root,items,'桌面待初始化',desktop=False)
    later=profile(root,items,'稍后启用',desktop=False)
    folder=root/'跨工作区'
    folder.mkdir()
    with cx.server(src,cli) as rpc:
        def create(name):
            return rpc('project/create',name=name,roots=[dict(path=str(folder))],
                       idempotencyKey=str(uuid.uuid4()),metadata={})['project']['id']
        pid=create('演示项目')
        create('空项目')
        sid,file=rollout(src,folder,8)
        cx.index(rpc,sid,file,'演示会话',lambda:cx.set_project(rpc,src,sid,pid),register=True)
    def desktop(p):
        with closing(sqlite3.connect(p['home']/side.DB)) as db,db:
            db.execute('CREATE TABLE settings(scope TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(scope,key))')
            db.execute("INSERT INTO settings VALUES('global','unrelated','59')")
    def preview(target=dst):
        return relay.api(dict(op='projectPreview',source=src['id'],target=target['id']))
    def start(plan):
        return relay.api(dict(op='projectBegin',token=plan['token'],selected=[g['id'] for g in plan['projects']]))
    def finish(plan):
        return relay.api(dict(op='projectStep',token=plan['token'],remaining=1))
    def account(plan):
        return next(a for a in plan['accounts'] if a['id']==dst['id'])
    plan=preview()
    assert account(plan).get('desktop') is False,account(plan)
    assert all(g['targets']==[dst['id']] for g in plan['projects'])
    assert start(plan)['total']==1
    result=finish(plan)
    assert not result['errors'] and result['done']==1 and len(result['reports'])==2,result
    assert all(r['ok'] and not r['desktop'] for r in result['reports'])
    assert not (dst['home']/side.DB).exists()
    note=next(r['info'] for r in relay.activity() if '项目归属核验' in r['title'])
    assert '仅原生索引' in note and '桌面归属' in note,note
    print('PASS · detects native-only target, reads back project, clear operation history')

    stale=preview(later)
    assert start(stale)['total']==1
    desktop(later)
    try:finish(stale)
    except ValueError as exc:assert '变化' in str(exc)
    else:raise AssertionError('Desktop availability changed between confirmation and execution')
    assert not cx.metadata(later) and not cx.catalog(later['home'])
    print('PASS · stale desktop preflight stops before writing')

    desktop(dst)
    original=cx.metadata(dst)[sid]
    oldfile=cx.existing(dst['home']/original['rollout_path'])
    digest=cx.checksum(oldfile)
    before=cx.catalog(dst['home'])
    repair=preview()
    assert account(repair)['desktop']
    byname={g['name']:g for g in repair['projects']}
    assert byname['演示项目']['attach']==1 and byname['演示项目']['copy']==0
    assert byname['空项目'].get('publish')==1,byname['空项目']
    assert start(repair)['total']==1
    outcome=finish(repair)
    assert not outcome['errors'] and outcome['done']==0 and len(outcome['reports'])==2,outcome
    assert all(r['desktop'] and r['ok'] for r in outcome['reports'])
    f=side.read(dst['home'])
    assert len(f[side.ORDER])==2 and {p['name'] for p in f[side.PROJECTS].values()}==set(byname)
    assert f[side.ASSIGN][sid]['projectId']==original['project_id']
    assert cx.catalog(dst['home'])==before and cx.checksum(oldfile)==digest
    assert all(not any(g.get(k) for k in ('attach','copy','publish','create')) for g in preview()['projects'])
    print('PASS · publish pre-existing native projects including empty, same IDs, no duplicate')

    batch=cx.latest(dst)
    relay.api(dict(op='codexUndo',target=dst['id'],batch=batch['id']))
    f=side.read(dst['home'])
    assert not f[side.ORDER] and not f[side.ASSIGN] and not f[side.PROJECTS],f
    assert cx.catalog(dst['home'])==before and cx.checksum(oldfile)==digest
    assert not cx.metadata(dst)[sid]['archived']
    print('PASS · undo repairs only, preserve the native project and local history')


if __name__=='__main__':
    if sys.argv[1:]!=['--native']:raise SystemExit('Run --native to test with temporary profiles only')
    with sandbox(native=True) as args:run(*args)
