// Node 24, built-ins only. Default command validates without contacting any remote.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');

const output = 'dist';
const extras = ['.nojekyll','join/_headers'];
function check(root, manifest) {
    const expected = new Set(manifest);
    assert(expected.size === manifest.length && expected.has('index.html') && expected.has('404.html'), 'Invalid public manifest');
    const dirs = new Set();
    for (const name of manifest) {
        const parts = name.split('/');
        assert(parts.every(part => /^[a-z0-9_+-][a-z0-9_+.-]*$/i.test(part) &&
            !/^(docs|tests?|scripts|tools|hangout-internal|hangout-worker|node_modules|private|worker|pr-assets|gpt|backup.*|dist|preview-dist|admin|_headers)$/i.test(part)), 'Forbidden path ' + name);
        assert(!/(?:~|\.(?:bak|backup|orig|old|tmp|swp|sql|log|zip|ini|env|toml|ya?ml|pem|key)|(?:^|\/)(?:package(?:-lock)?\.json|(?:[\w-]+\.)?config\.[\w.]+))$/i.test(name) || name === 'join/config.js', 'Forbidden file ' + name);
        while (parts.length > 1) {
            parts.pop();
            dirs.add(parts.join('/'));
        }
    }
    function visit(dir) {
        const parent = path.join(root, dir);
        assert(fs.lstatSync(parent).isDirectory(), 'Expected real directory ' + dir);
        for (const entry of fs.readdirSync(parent, {withFileTypes:true})) {
            const rel = dir ? dir + '/' + entry.name : entry.name;
            if (entry.isDirectory() && dirs.has(rel)) visit(rel);
            else {
                assert(entry.isFile(), 'Unexpected directory, link or special file ' + rel);
                if (!extras.includes(rel)) assert(expected.delete(rel), 'Unexpected file ' + rel);
            }
        }
    }
    visit('');
    assert.equal(expected.size, 0, 'Missing files ' + [...expected].join(', '));
}

// Build the tree directly from verified bytes. Never stage the checkout or inherit main history.
function publish(root, files, sha) {
    const env = {...process.env, GIT_AUTHOR_NAME:'Band publisher', GIT_AUTHOR_EMAIL:'publisher@users.noreply.github.com',
        GIT_COMMITTER_NAME:'Band publisher', GIT_COMMITTER_EMAIL:'publisher@users.noreply.github.com'};
    function git(...args) {
        return execFileSync('git', args, {env,encoding:'utf8'}).trim();
    }
    assert.equal(git('rev-parse','HEAD'), sha);
    const branch = 'refs/heads/publish-prod';
    const remote = ref => git('ls-remote','--refs','origin',ref).split('\t')[0];
    const previous = remote(branch);
    if (previous) {
        git('fetch','--no-tags','origin',branch);
        assert.equal(git('rev-parse','FETCH_HEAD'), previous);
        assert.equal(git('ls-tree','--name-only',previous),'public','Unexpected publish branch root');
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'publish-'));
    try {
        env.GIT_INDEX_FILE = path.join(tmp,'index');
        git('read-tree','--empty');
        const rows = files.map(name => {
            const oid = git('hash-object','-w','--no-filters','--',path.join(root,name));
            return '100644 blob ' + oid + '\tpublic/' + name + '\n';
        });
        execFileSync('git',['update-index','--index-info'],{env,input:rows.join('')});
        const tree = git('write-tree');
        assert.equal(git('ls-remote','--exit-code','origin','refs/heads/main').split('\t')[0],sha,'Stale main');
        if (previous && git('rev-parse',previous+'^{tree}') === tree) return;
        const next = git('commit-tree',tree,...(previous ? ['-p',previous] : []),'-m','Publish public site from ' + sha);
        git('push','origin',next+':'+branch);
        console.log('Published',next,'from',sha);
    } finally {
        fs.rmSync(tmp,{recursive:true,force:true});
    }
}

if (require.main === module) {
    const files = fs.readFileSync(path.join(__dirname,'public-files.list'),'utf8').trim().split(/\r?\n/);
    check(output,files);
    console.log('Verified',files.length,'public files');
    if (process.argv[2] === '--publish') {
        assert.equal(process.env.GITHUB_EVENT_NAME,'push');
        assert.equal(process.env.GITHUB_REF,'refs/heads/main');
        publish(output,files,process.env.GITHUB_SHA);
    }
}
module.exports = {check,publish};
