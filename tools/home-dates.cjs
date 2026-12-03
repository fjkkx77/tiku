const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const marker = /(\/\/ <subject-dates>\r?\n)const SUBJECT_DATES = ([\s\S]+?);(\r?\n\/\/ <\/subject-dates>)/;

function fingerprint(page) {
  const data = /^const QUIZ\s*=[\s\S]+?(?=^<\/script>)/m.exec(page)?.[0];
  return data && createHash('sha256').update(data.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
}

function datesFromHistory(root, file, signature, savedCreated, now) {
  if (!fs.existsSync(path.join(root,'.git'))) return [savedCreated || now, now];
  const git = (...args) => execFileSync('git', args, { cwd:root, encoding:'utf8', windowsHide:true, maxBuffer:12*1024*1024 }).trim();
  const revisions = git('log','--format=%H %ct','--',file).split(/\r?\n/).filter(Boolean);
  if (!revisions.length) return [savedCreated || now, now];
  const created = savedCreated || Number(revisions.at(-1).split(' ')[1]) * 1000;
  let modified;
  for (const revision of revisions) {
    const [commit, seconds] = revision.split(' ');
    if (fingerprint(git('show',`${commit}:${file}`)) !== signature) break;
    modified = Number(seconds) * 1000;
  }
  return [created, Math.max(created, modified || now)];
}

function updateHomeDates(root, check) {
  const home = path.join(root,'index.html');
  const source = fs.readFileSync(home,'utf8');
  const block = marker.exec(source);
  if (!block) throw Error('首页缺少题库日期区块');
  const saved = JSON.parse(block[2]);
  const catalog = /^const SUBJECTS = \[([\s\S]+?)^\];/m.exec(source)?.[1];
  const subjects = [...(catalog || '').matchAll(/\{\s*key:'([^']+)',[^\n]*?href:'\.\/([\w-]+)\/'/g)];
  if (!subjects.length) throw Error('首页缺少科目定义');

  const dates = {}, stale = [], now = Date.now();
  for (const [, key, folder] of subjects) {
    const file = folder + '/index.html';
    const signature = fingerprint(fs.readFileSync(path.join(root,file),'utf8'));
    if (!signature) throw Error('无法读取题库内容：' + file);
    const previous = saved[key];
    if (previous?.[2] === signature) dates[key] = previous;
    else if (check) stale.push(key);
    else dates[key] = [...datesFromHistory(root,file,signature,previous?.[0],now),signature];
  }
  if (check) {
    if (stale.length || JSON.stringify(dates) !== JSON.stringify(saved)) {
      console.error('首页题库日期需要更新（先运行 node tools/stamp.cjs）' + (stale.length ? '：'+stale.join('、') : ''));
      return false;
    }
  } else if (JSON.stringify(dates) !== JSON.stringify(saved)) {
    const eol = block[1].endsWith('\r\n') ? '\r\n' : '\n';
    const rows = Object.entries(dates).map(([key, val]) => '  ' + JSON.stringify(key) + ': ' + JSON.stringify(val));
    const body = ['{',rows.join(','+eol),'}'].join(eol);
    fs.writeFileSync(home,source.replace(marker,(_,start,_data,end) => start+'const SUBJECT_DATES = '+body+';'+end));
    console.log('已更新 '+subjects.length+' 个科目的首页日期');
  }
  return true;
}

module.exports = { updateHomeDates };
