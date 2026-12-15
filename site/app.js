const latestEl = document.querySelector('#latest');
const listEl = document.querySelector('#episode-list');
const countEl = document.querySelector('#episode-count');
const minutesEl = document.querySelector('#total-minutes');

let episodes = [];
let selectedId = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const rest = String(total % 60).padStart(2, '0');
  return `${minutes}:${rest}`;
}

function speakerName(speaker) {
  return speaker === 'feiyu' ? '飞雨' : '小月';
}

function renderEpisode(episode) {
  selectedId = episode.id || episode.date;
  const topics = (episode.topics || []).map((topic) => `
    <li>
      <a href="${escapeHtml(topic.sourceUrl)}" target="_blank" rel="noopener noreferrer">
        ${escapeHtml(topic.title)}
      </a>
      <small>${escapeHtml(topic.sourceName || '来源')}</small>
    </li>
  `).join('');

  const transcript = (episode.transcript || []).map((line) => `
    <button class="line" type="button" data-start="${Number(line.startSec) || 0}">
      <span class="time">${formatTime(line.startSec)}</span>
      <span>
        <span class="speaker ${escapeHtml(line.speaker)}">${speakerName(line.speaker)}：</span>
        ${escapeHtml(line.text)}
      </span>
    </button>
  `).join('');

  latestEl.innerHTML = `
    <div class="date">${escapeHtml(episode.date)} · ${formatTime(episode.durationSec)}</div>
    <h2>${escapeHtml(episode.title)}</h2>
    <p class="summary">${escapeHtml(episode.summary)}</p>
    ${episode.audioUrl
      ? `<audio id="player" controls preload="metadata" src="${escapeHtml(episode.audioUrl)}"></audio>`
      : '<div class="no-audio">这一期暂无音频，文字稿可以先看。</div>'}
    <ol class="topics">${topics}</ol>
    <div class="transcript" aria-label="同步文字稿">${transcript}</div>
  `;

  const player = document.querySelector('#player');
  const lines = [...latestEl.querySelectorAll('.line')];
  lines.forEach((line) => {
    line.addEventListener('click', () => {
      if (!player) return;
      player.currentTime = Number(line.dataset.start) || 0;
      player.play();
    });
  });
  player?.addEventListener('timeupdate', () => {
    let active = null;
    for (const line of lines) {
      if (player.currentTime >= Number(line.dataset.start)) active = line;
    }
    lines.forEach((line) => line.classList.toggle('active', line === active));
  });

  renderList();
}

function renderList() {
  listEl.innerHTML = episodes.map((episode) => `
    <button class="episode-button ${(episode.id || episode.date) === selectedId ? 'selected' : ''}"
            type="button" data-id="${escapeHtml(episode.id || episode.date)}">
      <span>
        <strong>${escapeHtml(episode.title)}</strong>
        <small>${escapeHtml(episode.date)} · ${(episode.topics || []).length} 条话题</small>
      </span>
      <span class="duration">${formatTime(episode.durationSec)}</span>
    </button>
  `).join('');

  listEl.querySelectorAll('.episode-button').forEach((button) => {
    button.addEventListener('click', () => {
      const episode = episodes.find((item) => (item.id || item.date) === button.dataset.id);
      if (episode) {
        renderEpisode(episode);
        latestEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });
}

async function loadEpisodes() {
  try {
    const response = await fetch(`data/episodes.json?v=${Date.now()}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    episodes = Array.isArray(data) ? data : data.episodes || [];
    episodes.sort((a, b) => String(b.date).localeCompare(String(a.date)));

    countEl.textContent = `共 ${episodes.length} 期`;
    const totalMinutes = Math.round(
      episodes.reduce((sum, episode) => sum + (Number(episode.durationSec) || 0), 0) / 60
    );
    minutesEl.textContent = totalMinutes ? `累计约 ${totalMinutes} 分钟` : '';

    if (!episodes.length) {
      latestEl.innerHTML = '<div class="empty">还没有节目。运行一次每日生成脚本后，第一期会出现在这里。</div>';
      listEl.innerHTML = '';
      return;
    }
    renderEpisode(episodes[0]);
  } catch (error) {
    latestEl.innerHTML = `<div class="empty">节目数据加载失败：${escapeHtml(error.message)}</div>`;
    countEl.textContent = '读取失败';
  }
}

loadEpisodes();
