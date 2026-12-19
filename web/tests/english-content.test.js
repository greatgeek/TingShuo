'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const web = path.resolve(__dirname,'..');
const courses = require('../../backend/internal/english/courses.json');
const films = require('../english/films/index.json');
const shows = require('../english/podcasts/index.json');
const stories = require('../english/stories/index.json');

function file(url, folder) {
  assert.ok(url.startsWith('/english/'+folder+'/'));
  const filename = path.resolve(web, '.'+url);
  assert.equal(path.dirname(filename), path.join(web,'english',folder));
  assert.ok(fs.statSync(filename).size>0, url);
}
function timeline(times) {
  assert.equal(times[0],0);
  assert.ok(times.every((t,i)=>Number.isFinite(t)&&(!i||t>times[i-1])));
}
for(const {id,lines,words} of courses) {
  test('English audio, film, podcast and pages agree for '+id,()=>{
    const film = films.find(f=>f.course===id);
    file(film.src,'films');
    assert.equal(film.edges.length,lines.length+1);
    timeline(film.edges);
    const show = shows[id];
    file(show.src,'podcasts');
    timeline(show.sections);
    assert.equal(show.sections.length,3);
    timeline(show.tracks.map(t=>t.start));
    const keys = lines.map((_,i)=>id+'-s'+i);
    const phrases = words.flatMap((w,i)=>[id+'-w'+i,id+'-x'+i,keys[w.line]]);
    assert.deepEqual(show.tracks.map(t=>t.key),[...keys,...phrases,...keys]);
    for(const k of new Set([...keys,...phrases])) file('/english/audio/'+k+'.mp3','audio');
    const {pages} = stories[id];
    assert.equal(pages.length,lines.length);
    for(const p of pages) {
      if(p.image) file(p.image,'stories');
      else assert.ok(p.symbol);
    }
  });
}
test('English action names do not overlap across modules',()=>{
  const names=new Map();
  const folder=path.join(web,'js');
  for(const name of fs.readdirSync(folder).filter(n=>/^en-.*\.js$/.test(n))){
    const code=fs.readFileSync(path.join(folder,name),'utf8');
    for(const [key] of code.matchAll(/(?:commands|screens|hooks|parts)\.\w+(?=\s*=(?!=))/g)){
      assert.ok(!names.has(key),key+' defined by '+name+' and '+names.get(key));
      names.set(key,name);
    }
  }
});
