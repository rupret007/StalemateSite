// Run against the freshly built package using only a disposable local Git remote.
const {check,publish} = require('./publish-public.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const files = fs.readFileSync(path.join(__dirname,'public-files.list'),'utf8').trim().split(/\r?\n/);
const source = path.resolve('dist');
require('node:child_process').execFileSync(process.execPath,[path.join(__dirname,'publish-public.cjs')],{stdio:'inherit'});
check(source,files);
const cwd = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'band-'));
const git = (...args) => require('node:child_process').execFileSync('git',args,{encoding:'utf8'}).trim();
try {
    process.chdir(temp);
    fs.mkdirSync('fixture');
    for (const name of ['404.html','index.html']) fs.writeFileSync('fixture/'+name,name);
    const tiny = ['404.html','index.html'];
    check('fixture',tiny);
    for (const bad of ['docs','tests','scripts','tools','hangout-internal','hangout-worker','node_modules','.git','backup_restore_point','unknown']) {
        fs.mkdirSync('fixture/'+bad);
        assert.throws(()=>check('fixture',tiny),/Unexpected/);
        fs.rmdirSync('fixture/'+bad);
    }
    for (const bad of ['.env','.htaccess','backup.zip','config.js','vite.config.js','foo.bak','extra.html']) {
        fs.writeFileSync('fixture/'+bad,'x');
        assert.throws(()=>check('fixture',tiny),/Unexpected/);
        fs.unlinkSync('fixture/'+bad);
    }
    fs.unlinkSync('fixture/index.html');
    assert.throws(()=>check('fixture',tiny),/Missing/);
    fs.symlinkSync('404.html','fixture/index.html');
    assert.throws(()=>check('fixture',tiny),/Unexpected/);

    git('init','-q','--bare','remote.git');
    git('init','-q','-b','main','source');
    process.chdir('source');
    git('remote','add','origin',path.join(temp,'remote.git'));
    function advance(message) {
        git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm',message,'--allow-empty');
        git('push','-q','origin','main');
        return git('rev-parse','HEAD');
    }
    fs.writeFileSync('private.txt','fixture');
    git('add','private.txt');
    const a = advance('first');
    publish(source,files,a);
    const ref = 'refs/remotes/origin/publish-prod';
    assert.equal(git('rev-list','--count',ref),'1');
    assert.deepEqual(git('ls-tree','-r','--name-only',ref).split('\n').sort(),files.map(f=>'public/'+f).sort());
    const hashes = git('ls-tree','-r',ref).split('\n');
    for (const row of hashes) {
        const [meta,file] = row.split('\t');
        assert.equal(meta,'100644 blob '+git('hash-object','--no-filters',path.join(source,file.slice(7))));
    }
    publish(source,files,a);
    assert.equal(git('rev-list','--count',ref),'1');
    const b = advance('second');
    git('checkout','-q','--detach',a);
    assert.throws(()=>publish(source,files,a),/Stale main/);
    git('checkout','-q','main');
    fs.unlinkSync('../fixture/index.html');
    fs.writeFileSync('../fixture/index.html','updated');
    check('../fixture',tiny);
    publish('../fixture',tiny,b);
    assert.equal(git('rev-list','--count',ref),'2');
    assert.equal(git('ls-tree','-r','--name-only',ref),'public/404.html\npublic/index.html');
    console.log('PASS: exact bytes, 19 invalid packages, orphan history, idempotence, stale rejection and clean fast-forward');
} finally {
    process.chdir(cwd);
    fs.rmSync(temp,{recursive:true,force:true});
}
