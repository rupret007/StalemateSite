'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const brands = [
    { mount: 'StalemateSite', dist: 'dist', paths: ['play', 'assets/mark.svg', 'countdown.js',
        'site-base.js', 'js/music-preference.js', 'js/site-player.js'] },
    { mount: 'RadDadSite', dist: 'dist/client', paths: ['play', 'RadDad_Logo.jpg'] }
];
const soloPages = ['index', 'TurdAnoid', 'chess', 'crapeights', 'turdjack',
    'turdomania', 'turdrummy', 'turdrush', 'turdspades', 'turdtris'];
const maxAssetBytes = 25 * 1024 * 1024;

function git(repo, ...args) {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
}

function packageDemoSolo(out, sources) {
    if (!fs.statSync(out).isDirectory() || !fs.existsSync(path.join(out, 'r'))) {
        throw new Error('Build the ordinary beta assets first.');
    }
    const files = brands.flatMap(({ mount, dist, paths }, index) => {
        const { repo, revision } = sources[index];
        if (!/^[a-f0-9]{40}$/.test(revision) || git(repo, 'rev-parse', 'HEAD').trim() !== revision
            || git(repo, 'status', '--porcelain', '--untracked-files=no').trim()) {
            throw new Error('Expected the exact clean branded revision for ' + mount);
        }
        if (fs.existsSync(path.join(out, mount))) throw new Error('Rebuild ordinary beta assets before restaging ' + mount);
        const names = git(repo, 'ls-tree', '-r', '--name-only', '-z', revision, '--', ...paths)
            .split('\0').filter(name => name && !name.split('/').some(part => part.startsWith('.')));
        for (const name of [...soloPages.map(page => 'play/' + page + '.html'), ...paths.slice(1)]) {
            if (!names.includes(name)) throw new Error('Missing reviewed solo asset ' + mount + '/' + name);
        }
        return names.map(name => {
            const staged = path.join(repo, dist, name);
            const source = path.join(repo, name);
            const asset = fs.lstatSync(staged);
            if (!asset.isFile() || !fs.lstatSync(source).isFile() || asset.size > maxAssetBytes
                || !fs.readFileSync(staged).equals(fs.readFileSync(source))) {
                throw new Error('Branded package differs from its clean checkout or exceeds the asset limit: ' + mount + '/' + name);
            }
            return { staged, dest: path.join(out, mount, name) };
        });
    });
    for (const { staged, dest } of files) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(staged, dest, fs.constants.COPYFILE_EXCL);
    }
    return files.length;
}

if (require.main === module) {
    const [stalemate, stalemateRevision, radDad, radDadRevision] = process.argv.slice(2);
    if (!stalemate || !stalemateRevision || !radDad || !radDadRevision || process.argv.length !== 6) {
        throw new Error('Usage: package-demo-solo.cjs <Stalemate checkout> <commit> <Rad Dad checkout> <commit>');
    }
    const count = packageDemoSolo(path.resolve(__dirname, '..', '.beta-assets'), [
        { repo: path.resolve(stalemate), revision: stalemateRevision },
        { repo: path.resolve(radDad), revision: radDadRevision }
    ]);
    console.log('Staged ' + count + ' checked solo preview assets in the existing beta binding.');
}

module.exports = { packageDemoSolo };
