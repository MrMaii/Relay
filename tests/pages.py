"""Round-trip one synthetic paged thread without borrowing a real database layout or account."""
from contextlib import closing
import shutil
import sqlite3
import uuid

from fixtures import sandbox, profile


def check(folder,relay,profiles):
    cx=relay.cx
    acct=profile(folder,profiles)
    home=acct['home']
    sid=str(uuid.uuid4())
    state=home/'state_5.sqlite'
    db=home/'thread_history_1.sqlite'
    rows=[(sid,'old'),('unrelated','safe')]
    file=home/'copy.jsonl'
    file.write_bytes(b'new\n')
    def backup():
        path=folder/str(uuid.uuid4())
        path.mkdir()
        (path/'previous.jsonl').write_bytes(b'old\n')
        entry=dict(sid=sid,savedAt=33,digest=cx.checksum(file),backupHash=cx.checksum(path/'previous.jsonl'))
        entry['pagesHash']=cx.backup_pages(acct,sid,path)
        return entry,path
    def blocked(call):
        try:call()
        except (sqlite3.Error,ValueError):return
        raise AssertionError('An incomplete or altered index was accepted')
    with closing(sqlite3.connect(state)) as con,con:
        con.execute('CREATE TABLE threads(id TEXT PRIMARY KEY, archived INTEGER, history_mode TEXT,'+
                    ','.join(k+' INTEGER' for k in cx.FIELDS.split(','))+')')
        con.execute("INSERT INTO threads VALUES(?,0,'paginated',"+','.join('11' for _ in cx.FIELDS.split(','))+')',(sid,))
    blocked(backup)
    with closing(sqlite3.connect(state)) as con,con:
        con.execute("UPDATE threads SET history_mode='legacy'")
    legacy,path=backup()
    with closing(sqlite3.connect(state)) as con,con:
        con.execute("UPDATE threads SET history_mode='paginated',updated_at_ms=33")
    blocked(lambda:cx.restore_pages(acct,legacy,path,file))
    assert file.read_bytes()==b'new\n'
    with closing(sqlite3.connect(state)) as con,con:
        con.execute("UPDATE threads SET updated_at_ms=11")
    with closing(sqlite3.connect(db)) as con,con:
        for table in cx.PAGES:
            con.execute(f'CREATE TABLE {table}(thread_id TEXT,content TEXT)')
            con.executemany(f'INSERT INTO {table} VALUES(?,?)',rows)
    entry,path=backup()
    with closing(sqlite3.connect(db)) as con,con:
        for table in cx.PAGES:
            con.execute(f'INSERT INTO {table} VALUES(?,?)',(sid,'added'))
    with closing(sqlite3.connect(state)) as con,con:
        con.execute('UPDATE threads SET updated_at_ms=33')
    tamper=path.parent/'tamper'
    shutil.copytree(path,tamper)
    (tamper/'previous.jsonl').write_bytes(b'unknown\n')
    blocked(lambda:cx.restore_pages(acct,entry,tamper,file))
    with closing(sqlite3.connect(db)) as con,con:
        con.execute(f'ALTER TABLE {cx.PAGES[-1]} ADD COLUMN unexpected TEXT')
    blocked(lambda:cx.restore_pages(acct,entry,path,file))
    assert file.read_bytes()==b'new\n'
    with closing(sqlite3.connect(db)) as con,con:
        for table in cx.PAGES:
            assert con.execute(f'SELECT count(*) FROM {table}').fetchone()[0]==3
        con.execute(f'ALTER TABLE {cx.PAGES[-1]} DROP COLUMN unexpected')
    cx.restore_pages(acct,entry,path,file)
    assert file.read_bytes()==b'old\n'
    with closing(sqlite3.connect(db)) as con,con:
        for t in cx.PAGES:assert sorted(con.execute(f'SELECT * FROM {t}'))==sorted(rows)
    with closing(sqlite3.connect(state)) as con:
        assert con.execute('SELECT updated_at_ms FROM threads').fetchone()[0]==11
    print('PASS · paged backup and undo · unrelated rows kept · missing index, altered snapshot, changed schema and mode blocked')


if __name__=='__main__':
    with sandbox() as args:check(*args)
