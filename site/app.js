const latestEl=document.querySelector('#latest');
const listEl=document.querySelector('#episode-list');
const countEl=document.querySelector('#episode-count');
const minutesEl=document.querySelector('#total-minutes');
const player=document.querySelector('#player');
const bar=document.querySelector('#player-bar');
const toggle=document.querySelector('#toggle-play');
const progress=document.querySelector('#progress');
const timeLabel=document.querySelector('#time-label');
const nowTitle=document.querySelector('#now-title');
let episodes=[],selectedId=null,current=null,speedIndex=0;
const speeds=[1,1.25,1.5,2];

const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
const fmt=s=>{const t=Math.max(0,Math.floor(Number(s)||0));return `${Math.floor(t/60)}:${String(t%60).padStart(2,'0')}`};
const speakerName=s=>(s==='male'||s==='feiyu')?'陈默':'林清';
const epNo=ep=>String(episodes.length-episodes.indexOf(ep)).padStart(2,'0');

function playEpisode(ep,start=0){
  if(!ep?.audioUrl)return;
  if(current!==ep){current=ep;player.src=ep.audioUrl;nowTitle.textContent=ep.title;bar.hidden=false;}
  player.currentTime=start;player.play();
}
function renderEpisode(ep){
  selectedId=ep.id||ep.date;
  const topics=(ep.topics||[]).map(t=>`<li><div><a href="${esc(t.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(t.title)}</a><small>${esc(t.sourceName||'来源')} · 原文链接</small></div></li>`).join('');
  const transcript=(ep.transcript||[]).map(l=>`<button class="line" type="button" data-start="${Number(l.startSec)||0}"><span class="time">${fmt(l.startSec)}</span><span><span class="speaker ${esc(l.speaker)}">${speakerName(l.speaker)}：</span>${esc(l.text)}</span></button>`).join('');
  latestEl.innerHTML=`<div class="episode-grid">
    <div>
      <div class="meta">EP ${epNo(ep)} · ${esc(ep.date)} · ${fmt(ep.durationSec)}</div>
      <h2>${esc(ep.title)}</h2><p class="summary">${esc(ep.summary)}</p>
      <div class="play-block">${ep.audioUrl?`<button id="play-current" type="button">▶ 播放这一期</button>`:'<span class="no-audio">这一期暂无音频，文字稿可以先看。</span>'}</div>
      <ol class="topics">${topics}</ol>
    </div>
    <aside class="transcript-panel">
      <div class="transcript-head"><strong>同步文字稿</strong><label class="follow"><input id="follow" type="checkbox" checked> 跟随音频滚动</label></div>
      <div class="transcript" aria-label="同步文字稿">${transcript}</div>
    </aside></div>`;
  document.querySelector('#play-current')?.addEventListener('click',()=>playEpisode(ep));
  latestEl.querySelectorAll('.line').forEach(line=>line.addEventListener('click',()=>playEpisode(ep,Number(line.dataset.start)||0)));
  renderList();
}
function renderList(){
  listEl.innerHTML=episodes.map(ep=>`<button class="episode-button ${(ep.id||ep.date)===selectedId?'selected':''}" type="button" data-id="${esc(ep.id||ep.date)}">
    <span class="ep-play">▶</span><span><strong>EP ${epNo(ep)} · ${esc(ep.title)}</strong><small>${esc(ep.date)} · ${(ep.topics||[]).length} 条话题</small></span>
    <span class="duration">${fmt(ep.durationSec)}</span></button>`).join('');
  listEl.querySelectorAll('.episode-button').forEach(btn=>btn.addEventListener('click',()=>{
    const ep=episodes.find(e=>(e.id||e.date)===btn.dataset.id);
    if(ep){renderEpisode(ep);latestEl.scrollIntoView({behavior:'smooth'});}
  }));
}
async function loadEpisodes(){
  try{
    const r=await fetch(`data/episodes.json?v=${Date.now()}`);
    if(!r.ok)throw new Error(`HTTP ${r.status}`);
    const data=await r.json();
    episodes=(Array.isArray(data)?data:data.episodes||[]).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
    countEl.textContent=episodes.length;
    minutesEl.textContent=Math.round(episodes.reduce((s,e)=>s+(Number(e.durationSec)||0),0)/60);
    if(!episodes.length){latestEl.innerHTML='<div class="empty">还没有节目。</div>';return;}
    renderEpisode(episodes[0]);
  }catch(e){latestEl.innerHTML=`<div class="empty">节目数据加载失败：${esc(e.message)}</div>`;}
}
document.querySelector('#play-latest').addEventListener('click',()=>{if(episodes[0]){renderEpisode(episodes[0]);playEpisode(episodes[0]);}});
toggle.addEventListener('click',()=>player.paused?player.play():player.pause());
document.querySelector('#back15').addEventListener('click',()=>player.currentTime=Math.max(0,player.currentTime-15));
document.querySelector('#forward15').addEventListener('click',()=>player.currentTime=Math.min(player.duration||0,player.currentTime+15));
document.querySelector('#speed').addEventListener('click',e=>{speedIndex=(speedIndex+1)%speeds.length;player.playbackRate=speeds[speedIndex];e.target.textContent=`${speeds[speedIndex]}×`;});
progress.addEventListener('input',()=>{if(player.duration)player.currentTime=player.duration*progress.value/1000;});
player.addEventListener('play',()=>toggle.textContent='❚❚');
player.addEventListener('pause',()=>toggle.textContent='▶');
player.addEventListener('timeupdate',()=>{
  if(player.duration)progress.value=Math.round(player.currentTime/player.duration*1000);
  timeLabel.textContent=`${fmt(player.currentTime)} / ${fmt(player.duration)}`;
  if(!current||(current.id||current.date)!==selectedId)return;
  let active=null;
  const lines=[...latestEl.querySelectorAll('.line')];
  for(const line of lines)if(player.currentTime>=Number(line.dataset.start))active=line;
  lines.forEach(l=>l.classList.toggle('active',l===active));
  if(active&&document.querySelector('#follow')?.checked)active.scrollIntoView({block:'nearest'});
});
loadEpisodes();
