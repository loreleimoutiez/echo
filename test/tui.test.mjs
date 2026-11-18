import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';

test('TUI edits assistant, keeps typing intact after modals, opens panels and handles resize',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'echo-pty-'));
 try{
 const result=spawnSync('python3',['-c',String.raw`
import os, pty, subprocess, fcntl, termios, struct, select, time, sqlite3, signal, re, sys
master, slave=pty.openpty()
fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',36,120,0,0))
env=dict(os.environ, TERM='xterm-256color', ECHO_DATA_DIR=sys.argv[1])
p=subprocess.Popen([sys.argv[2],'--disable-warning=ExperimentalWarning','src/main.mjs'],stdin=slave,stdout=slave,stderr=slave,env=env,close_fds=True)
os.close(slave)
output=bytearray()
def collect(seconds=.3):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  ready,_,_=select.select([master],[],[],.03)
  if ready:
   try: output.extend(os.read(master,65536))
   except OSError: break
def key(value,wait=.3):
 os.write(master,value);collect(wait)
try:
 deadline=time.monotonic()+6
 while b'MESSAGE' not in output and time.monotonic()<deadline: collect(.1)
 assert b'MESSAGE' in output,'TUI startup failed: '+output.decode(errors='replace')[-500:]
 key(b'\x1bOS') # F4 assistant configuration
 key(b'\r') # edit identity
 key(b'\x13') # save, returning to composer
 key('/personal exemple précis'.encode()+b'\x13',.6)
 db=sqlite3.connect(os.path.join(sys.argv[1],'echo.sqlite'))
 rows=db.execute('select text from memories').fetchall();db.close()
 assert rows==[('exemple précis',)],repr(rows)+' '+output.decode(errors='replace')[-3000:]
 for code in [b'\x1bOR',b'\x1bOQ',b'\x1b[15~',b'\x1b[21~']:
  key(code);key(b'\x1b')
 fcntl.ioctl(master,termios.TIOCSWINSZ,struct.pack('HHHH',24,70,0,0));p.send_signal(signal.SIGWINCH);collect(.4)
 key(b'\x03',.5)
 p.wait(timeout=3)
 assert p.returncode==0,'Exit '+str(p.returncode)+' '+output.decode(errors='replace')[-300:]
 assert b'Construire Echo' in output
 assert 'Configuration'.encode() in output
 assert not b'Echo : ' in output
 assert b'\x1b[?1049l' in output,'terminal not restored'
 print('PTY panels, Unicode input, identity, resize and shutdown: OK')
finally:
 if p.poll() is None: p.kill();p.wait()
 os.close(master)
`,directory,process.execPath],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:20000});
 assert.equal(result.status,0,result.stdout+'\n'+result.stderr);assert.match(result.stdout,/OK/);
 }finally{rmSync(directory,{recursive:true,force:true})}
});
