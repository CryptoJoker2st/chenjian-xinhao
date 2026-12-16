/* ============================================================
   晨间信号 · Morning Signal · Main Application Controller
   ============================================================ */

(function () {
  let episodes = window.SIGNAL_EPISODES || [];
  const i18nDict = window.SIGNAL_I18N || {};

  const SPEEDS = [1, 1.25, 1.5, 2, 0.75];
  let speedIdx = 0;
  let currentLang = "zh-CN";
  let currentEp = episodes[0];
  let lastRenderedActiveLine = -1;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? "0" : ""}${r}`;
  }

  function t(key) {
    const pack = i18nDict[currentLang] || i18nDict["zh-CN"] || {};
    return pack[key] || (i18nDict["zh-CN"] && i18nDict["zh-CN"][key]) || key;
  }

  function speakerLabel(spk) {
    if (spk === "male") return t("hostMaleName");
    return t("hostFemaleName");
  }

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function spawnPixelSparks(x, y) {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (let i = 0; i < 6; i++) {
      const p = document.createElement("span");
      p.className = "px-spark";
      p.style.left = `${x}px`;
      p.style.top = `${y}px`;
      const angle = (Math.PI * 2 * i) / 6 + (Math.random() - 0.5) * 0.4;
      const dist = 18 + Math.random() * 18;
      p.style.setProperty("--dx", `${Math.round(Math.cos(angle) * dist)}px`);
      p.style.setProperty("--dy", `${Math.round(Math.sin(angle) * dist)}px`);
      p.style.background = i % 2 === 0 ? "var(--flame)" : "var(--cool)";
      document.body.appendChild(p);
      setTimeout(() => p.remove(), 450);
    }
  }

  function scrambleEyebrow() {
    const el = $("heroEyebrow");
    if (!el) return;
    const finalTxt = el.getAttribute("data-text") || el.textContent;
    const glyphs = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789·:/#";
    let step = 0;
    const total = 18;
    const timer = setInterval(() => {
      step++;
      const revealCount = Math.floor((step / total) * finalTxt.length);
      let out = "";
      for (let i = 0; i < finalTxt.length; i++) {
        if (i < revealCount || finalTxt[i] === " ") {
          out += finalTxt[i];
        } else {
          out += glyphs[Math.floor(Math.random() * glyphs.length)];
        }
      }
      el.textContent = out;
      if (step >= total) {
        el.textContent = finalTxt;
        clearInterval(timer);
      }
    }, 34);
  }

  const ICON_PLAY_LG = '<svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5v11l9.5-5.5z"/></svg>';
  const ICON_PAUSE_LG = '<svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor"><rect x="3" y="2.5" width="3.6" height="11"/><rect x="9.4" y="2.5" width="3.6" height="11"/></svg>';
  const ICON_PLAY_SM = '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5v11l9.5-5.5z"/></svg>';
  const ICON_PAUSE_SM = '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor"><rect x="3" y="2.5" width="3.6" height="11"/><rect x="9.4" y="2.5" width="3.6" height="11"/></svg>';

  const engine = new window.SignalAudioEngine({
    onStateChange: (state) => {
      updatePlayerUI(state);
    },
    onTimeUpdate: (time, duration, activeIdx) => {
      const seekBar = $("seekBar");
      if (seekBar) {
        seekBar.max = Math.max(1, Math.round(duration));
        seekBar.value = time;
      }
      const pTime = $("playerTime");
      if (pTime) {
        pTime.textContent = `${fmtTime(time)} / ${fmtTime(duration)}`;
      }
      highlightTranscriptLine(activeIdx);
    },
    onVoicesReady: (voices, config) => {
      populateVoiceSelectors(voices, config);
    }
  });

  function showStickyPlayer() {
    $("stickyPlayer").classList.add("show");
    document.body.classList.add("has-player");
  }

  function hideStickyPlayer() {
    engine.pause();
    $("stickyPlayer").classList.remove("show");
    document.body.classList.remove("has-player");
  }

  function updatePlayerUI(state) {
    const { isPlaying, mode, currentTime, duration, playbackRate, bgmEnabled, episode } = state;

    const bigPlay = $("bigPlayBtn");
    const bigIcon = $("bigPlayIcon");
    const bigLbl = $("bigPlayLabel");
    if (bigPlay) bigPlay.classList.toggle("playing", isPlaying);
    if (bigIcon) bigIcon.innerHTML = isPlaying ? ICON_PAUSE_LG : ICON_PLAY_LG;
    if (bigLbl) {
      if (isPlaying) bigLbl.textContent = t("playingNow");
      else if (currentTime > 0.5 && currentTime < duration - 1) bigLbl.textContent = t("pausedNow");
      else bigLbl.textContent = t("playThisEp");
    }

    const modeText = mode === "real" ? t("modeReal") : t("modeDemo");
    [$("audioModeBadge"), $("playerModePill")].forEach((b) => {
      if (!b) return;
      b.textContent = modeText;
      b.classList.toggle("real", mode === "real");
    });

    const pPlay = $("playerPlayBtn");
    if (pPlay) pPlay.innerHTML = isPlaying ? ICON_PAUSE_SM : ICON_PLAY_SM;

    if (episode) {
      const pTitle = $("playerTitle");
      if (pTitle) pTitle.textContent = `${episode.shortDate} | ${episode.title}`;
    }

    const pTime = $("playerTime");
    if (pTime) pTime.textContent = `${fmtTime(currentTime)} / ${fmtTime(duration)}`;

    const seekBar = $("seekBar");
    if (seekBar) {
      seekBar.max = Math.max(1, Math.round(duration));
      seekBar.value = currentTime;
    }

    const speedBtn = $("speedBtn");
    if (speedBtn) speedBtn.textContent = `${playbackRate}x`;

    const bgmBtn = $("bgmBtn");
    if (bgmBtn) bgmBtn.classList.toggle("active", bgmEnabled);

    document.querySelectorAll(".ep-card").forEach((card) => {
      const id = card.getAttribute("data-ep-id");
      const btn = card.querySelector(".ep-play");
      if (!btn) return;
      const activePlaying = isPlaying && episode && episode.id === id;
      btn.innerHTML = activePlaying ? ICON_PAUSE_SM : ICON_PLAY_SM;
    });

    const clearBtn = $("clearCustomAudioBtn");
    if (clearBtn && episode) {
      clearBtn.style.display = engine.hasCustomAudio(episode.id) ? "inline-flex" : "none";
    }
  }

  function highlightTranscriptLine(idx) {
    if (idx === lastRenderedActiveLine) return;
    lastRenderedActiveLine = idx;
    const box = $("transcriptBox");
    if (!box) return;
    const rows = box.querySelectorAll(".tr-line");
    rows.forEach((row, i) => {
      const isOn = i === idx;
      row.classList.toggle("on", isOn);
      if (isOn && $("autoScrollChk") && $("autoScrollChk").checked && engine.isPlaying) {
        const targetTop = row.offsetTop - box.clientHeight * 0.32;
        box.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
      }
    });
  }

  function renderEpisode(ep, { pushUrl = false, autoPlay = false, startAt = 0 } = {}) {
    currentEp = ep;
    lastRenderedActiveLine = -1;

    $("npNum").textContent = ep.ep;
    $("npDate").textContent = ep.dateText;
    $("npDur").textContent = fmtTime(ep.durationSec);
    $("npTitle").textContent = ep.title;
    $("npSummary").textContent = ep.summary;

    const uploadTag = $("uploadEpTag");
    if (uploadTag) uploadTag.textContent = `${ep.ep} (${ep.id})`;
    const cmdGemini = $("cmdGemini");
    if (cmdGemini) {
      cmdGemini.textContent = `$env:GEMINI_API_KEY="你的API_KEY"\n.\\scripts\\generate_gemini_tts.ps1 -EpisodeId "${ep.id}"`;
    }
    const cmdClone = $("cmdClone");
    if (cmdClone) {
      cmdClone.textContent = `python scripts/clone_from_youtube.py extract --url "https://www.youtube.com/watch?v=_uRX6CaeBH4"\npython scripts/clone_from_youtube.py synth --episode ${ep.id} --engine fish-speech`;
    }

    const topicsEl = $("npTopics");
    topicsEl.innerHTML = "";
    ep.topics.forEach((topic, i) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "topic-item";
      const numStr = String(i + 1).padStart(2, "0");
      btn.innerHTML = `
        <span class="topic-idx">${numStr}</span>
        <span class="topic-text">${topic.title}</span>
        <span class="topic-ts">${fmtTime(topic.ts)}</span>
      `;
      btn.addEventListener("click", () => {
        showStickyPlayer();
        engine.seek(topic.ts, true);
      });
      li.appendChild(btn);
      topicsEl.appendChild(li);
    });

    const trBox = $("transcriptBox");
    trBox.innerHTML = "";
    ep.transcript.forEach((line, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tr-line";
      btn.setAttribute("role", "listitem");
      btn.dataset.idx = String(idx);
      btn.innerHTML = `
        <span class="tr-spk ${line.speaker}">${speakerLabel(line.speaker)}</span>
        <span class="tr-body">
          <div class="tr-txt">${line.text}</div>
          <div class="tr-ts">${fmtTime(line.ts)}</div>
        </span>
      `;
      btn.addEventListener("click", () => {
        showStickyPlayer();
        engine.seek(line.ts, true);
      });
      trBox.appendChild(btn);
    });
    trBox.scrollTop = 0;

    document.querySelectorAll(".ep-card").forEach((card) => {
      card.classList.toggle("cur", card.getAttribute("data-ep-id") === ep.id);
    });

    if (pushUrl && window.history && window.history.pushState) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("ep", ep.id);
        window.history.pushState({ epId: ep.id }, "", url.toString());
      } catch (_) {}
    }

    engine.loadEpisode(ep, autoPlay, startAt);
  }

  function renderArchive() {
    const list = $("episodeList");
    list.innerHTML = "";

    const totalSec = episodes.reduce((acc, e) => acc + e.durationSec, 0);
    $("statEpisodes").textContent = String(episodes.length);
    $("statMinutes").textContent = String(Math.round(totalSec / 60));
    $("archiveCount").textContent = `${episodes.length} EPISODES`;

    episodes.forEach((ep) => {
      const card = document.createElement("article");
      card.className = `ep-card${currentEp && currentEp.id === ep.id ? " cur" : ""}`;
      card.setAttribute("data-ep-id", ep.id);
      card.innerHTML = `
        <button class="ep-play" type="button" aria-label="播放 ${ep.ep}">${ICON_PLAY_SM}</button>
        <div class="ep-title">${ep.title}</div>
        <div class="ep-sub">
          <span class="ep-num">${ep.ep}</span>
          <span>${ep.dateText}</span>
          <span>· ${ep.topics.length} ${t("itemUnit")}</span>
        </div>
        <div class="ep-dur">${fmtTime(ep.durationSec)}</div>
      `;

      const playBtn = card.querySelector(".ep-play");
      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        showStickyPlayer();
        if (currentEp.id === ep.id) {
          engine.toggle();
        } else {
          renderEpisode(ep, { pushUrl: true, autoPlay: true, startAt: 0 });
        }
      });

      card.addEventListener("click", () => {
        if (currentEp.id !== ep.id) {
          renderEpisode(ep, { pushUrl: true, autoPlay: false, startAt: 0 });
        }
        $("nowPlaying").scrollIntoView({ behavior: "smooth", block: "start" });
      });

      list.appendChild(card);
    });
  }

  function applyLanguage(lang) {
    currentLang = i18nDict[lang] ? lang : "zh-CN";
    document.documentElement.lang = currentLang;
    document.title = t("pageTitle");

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key);
    });

    document.querySelectorAll(".tr-line").forEach((row) => {
      const idx = Number(row.dataset.idx);
      const line = currentEp && currentEp.transcript[idx];
      if (!line) return;
      const spkEl = row.querySelector(".tr-spk");
      if (spkEl) spkEl.textContent = speakerLabel(line.speaker);
    });

    renderArchive();
    updatePlayerUI({
      isPlaying: engine.isPlaying,
      mode: engine.mode,
      currentTime: engine.currentTime,
      duration: engine.duration,
      playbackRate: engine.playbackRate,
      bgmEnabled: engine.bgmEnabled,
      episode: currentEp
    });

    try {
      localStorage.setItem("signal_lang", currentLang);
    } catch (_) {}
  }

  function syncThemeIcons() {
    const isDark = document.documentElement.classList.contains("dark");
    const sun = $("themeIconSun");
    const moon = $("themeIconMoon");
    if (sun) sun.style.display = isDark ? "block" : "none";
    if (moon) moon.style.display = isDark ? "none" : "block";
  }

  function toggleTheme(originEvent) {
    const flip = () => {
      const isDark = document.documentElement.classList.toggle("dark");
      syncThemeIcons();
      try {
        localStorage.setItem("signal_theme", isDark ? "dark" : "light");
      } catch (_) {}
    };

    if (originEvent && typeof originEvent.clientX === "number") {
      document.documentElement.style.setProperty("--tx", `${originEvent.clientX}px`);
      document.documentElement.style.setProperty("--ty", `${originEvent.clientY}px`);
    }

    if (document.startViewTransition) {
      document.startViewTransition(flip);
    } else {
      flip();
    }
  }

  function populateVoiceSelectors(voices, config) {
    const selM = $("maleVoiceSelect");
    const selF = $("femaleVoiceSelect");
    if (!selM || !selF) return;

    const zh = voices.filter((v) => /zh|cmn|chinese/i.test(v.lang || v.name));
    const sorted = [...zh, ...voices.filter((v) => !zh.includes(v))];

    [
      [selM, config.male.voiceURI],
      [selF, config.female.voiceURI]
    ].forEach(([sel, activeURI]) => {
      sel.innerHTML = "";
      if (!sorted.length) {
        const opt = document.createElement("option");
        opt.textContent = "系统默认语音";
        sel.appendChild(opt);
        return;
      }
      sorted.forEach((v) => {
        const opt = document.createElement("option");
        opt.value = v.voiceURI;
        opt.textContent = `${v.name} (${v.lang})`;
        if (v.voiceURI === activeURI) opt.selected = true;
        sel.appendChild(opt);
      });
    });
  }

  function openDigestModal() {
    $("digestMeta").textContent = `MORNING DIGEST · ${currentEp.ep} · ${currentEp.shortDate}`;
    $("digestTitle").textContent = currentEp.title;
    const list = $("digestList");
    list.innerHTML = "";
    currentEp.topics.forEach((topic, i) => {
      const card = document.createElement("div");
      card.className = "digest-card";
      card.innerHTML = `
        <h4>
          <span class="px" style="color:var(--flame);font-size:11px">${String(i + 1).padStart(2, "0")}</span>
          <span>${topic.title}</span>
        </h4>
        <p>${topic.detail}</p>
      `;
      list.appendChild(card);
    });
    $("digestModal").showModal();
  }

  function getRssAbsoluteUrl() {
    try {
      return new URL("./feed.xml", window.location.href).href;
    } catch (_) {
      return "./feed.xml";
    }
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(successMsg);
    }
  }

  function initScrollReveal() {
    const items = Array.from(document.querySelectorAll(".mm-rv"));
    if (!("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("in"));
      return;
    }
    const revealVisibleOrPassed = () => {
      const vh = window.innerHeight || 900;
      items.forEach((el) => {
        if (el.classList.contains("in")) return;
        const rect = el.getBoundingClientRect();
        if (rect.top < vh * 0.96) {
          el.classList.add("in");
        }
      });
    };
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.05 }
    );
    items.forEach((el) => io.observe(el));
    window.addEventListener("scroll", revealVisibleOrPassed, { passive: true });
    revealVisibleOrPassed();
  }

  function bindEvents() {
    $("themeToggle").addEventListener("click", (e) => toggleTheme(e));
    $("langSelect").addEventListener("change", (e) => applyLanguage(e.target.value));

    $("heroPlayBtn").addEventListener("click", (e) => {
      spawnPixelSparks(e.clientX, e.clientY);
      showStickyPlayer();
      if (!episodes.length) return;
      if (!currentEp || currentEp.id !== episodes[0].id) {
        renderEpisode(episodes[0], { pushUrl: true, autoPlay: true, startAt: 0 });
      } else {
        engine.toggle();
      }
      $("nowPlaying").scrollIntoView({ behavior: "smooth", block: "start" });
    });

    $("heroSubBtn").addEventListener("click", () => $("subModal").showModal());
    $("heroVoiceBtn").addEventListener("click", () => $("voiceModal").showModal());
    $("navVoiceStudio").addEventListener("click", () => $("voiceModal").showModal());
    $("openVoiceFromEpBtn").addEventListener("click", () => $("voiceModal").showModal());
    $("openDigestBtn").addEventListener("click", openDigestModal);

    document.querySelectorAll("[data-open-sub]").forEach((el) => {
      el.addEventListener("click", () => $("subModal").showModal());
    });
    document.querySelectorAll("[data-open-voice], [data-open-voice-tab]").forEach((el) => {
      el.addEventListener("click", () => $("voiceModal").showModal());
    });
    document.querySelectorAll("[data-open-digest]").forEach((el) => {
      el.addEventListener("click", openDigestModal);
    });
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dlg = btn.closest("dialog");
        if (dlg) dlg.close();
      });
    });

    document.querySelectorAll("dialog.modal").forEach((dlg) => {
      dlg.addEventListener("click", (e) => {
        if (e.target === dlg) dlg.close();
      });
    });

    $("bigPlayBtn").addEventListener("click", (e) => {
      spawnPixelSparks(e.clientX, e.clientY);
      showStickyPlayer();
      engine.toggle();
    });

    $("playerPlayBtn").addEventListener("click", () => engine.toggle());
    $("skipBackBtn").addEventListener("click", () => engine.skip(-15));
    $("skipFwdBtn").addEventListener("click", () => engine.skip(30));
    $("speedBtn").addEventListener("click", () => {
      speedIdx = (speedIdx + 1) % SPEEDS.length;
      engine.setRate(SPEEDS[speedIdx]);
    });
    $("bgmBtn").addEventListener("click", () => {
      const on = engine.toggleBgm();
      showToast(on ? "已开启轻氛围铺底音" : "已关闭氛围铺底音");
    });
    $("closePlayerBtn").addEventListener("click", hideStickyPlayer);

    $("seekBar").addEventListener("input", (e) => {
      engine.seek(Number(e.target.value));
    });

    const rssUrl = getRssAbsoluteUrl();
    $("rssUrlDisplay").textContent = rssUrl;
    $("modalRssUrl").textContent = rssUrl;

    $("copyRssBtn").addEventListener("click", () => copyText(rssUrl, t("toastRssCopied")));
    $("modalCopyRssBtn").addEventListener("click", () => copyText(rssUrl, t("toastRssCopied")));
    $("shareEpBtn").addEventListener("click", () => {
      try {
        const u = new URL(window.location.href);
        u.searchParams.set("ep", currentEp.id);
        copyText(u.toString(), t("toastShareCopied"));
      } catch (_) {
        copyText(window.location.href, t("toastShareCopied"));
      }
    });

    $("shortcutInfoBtn").addEventListener("click", () => showToast(t("toastShortcuts")));

    // Voice Studio controls
    $("testMaleBtn").addEventListener("click", () => engine.testVoice("male"));
    $("testFemaleBtn").addEventListener("click", () => engine.testVoice("female"));

    $("maleVoiceSelect").addEventListener("change", (e) => {
      engine.updateVoiceConfig("male", { voiceURI: e.target.value });
    });
    $("femaleVoiceSelect").addEventListener("change", (e) => {
      engine.updateVoiceConfig("female", { voiceURI: e.target.value });
    });

    $("malePitch").addEventListener("input", (e) => {
      const v = Number(e.target.value);
      $("malePitchVal").textContent = v.toFixed(2);
      engine.updateVoiceConfig("male", { pitch: v });
    });
    $("maleRate").addEventListener("input", (e) => {
      const v = Number(e.target.value);
      $("maleRateVal").textContent = v.toFixed(2);
      engine.updateVoiceConfig("male", { rate: v });
    });
    $("femalePitch").addEventListener("input", (e) => {
      const v = Number(e.target.value);
      $("femalePitchVal").textContent = v.toFixed(2);
      engine.updateVoiceConfig("female", { pitch: v });
    });
    $("femaleRate").addEventListener("input", (e) => {
      const v = Number(e.target.value);
      $("femaleRateVal").textContent = v.toFixed(2);
      engine.updateVoiceConfig("female", { rate: v });
    });

    const dropZone = $("audioDropZone");
    const fileInput = $("audioFileInput");
    const handleFile = (file) => {
      if (!file) return;
      engine.attachCustomAudio(currentEp.id, file);
      showStickyPlayer();
      $("uploadStatusText").textContent = `已挂载：${file.name}（正在与 ${currentEp.ep} 字幕同步）`;
      showToast(t("toastAudioLoaded"));
    };

    dropZone.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) handleFile(e.target.files[0]);
      fileInput.value = "";
    });
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("drag");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag"));
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("drag");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleFile(e.dataTransfer.files[0]);
      }
    });

    $("clearCustomAudioBtn").addEventListener("click", () => {
      engine.clearCustomAudio(currentEp.id);
      $("uploadStatusText").innerHTML = `导入后将立即绑定到当前期数（<span id="uploadEpTag">${currentEp.ep} (${currentEp.id})</span>），并与右侧文字稿完整同步播放`;
      showToast("已切回内置演示配音模式");
    });

    window.addEventListener("popstate", () => {
      const ep = resolveEpisodeFromUrl();
      if (ep && ep.id !== currentEp.id) {
        renderEpisode(ep, { pushUrl: false, autoPlay: false, startAt: 0 });
      }
    });

    window.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      if (["INPUT", "SELECT", "TEXTAREA"].includes(tag)) return;
      if (document.querySelector("dialog[open]")) return;

      if (e.code === "Space") {
        e.preventDefault();
        showStickyPlayer();
        engine.toggle();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        showStickyPlayer();
        engine.skip(-15);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        showStickyPlayer();
        engine.skip(30);
      } else if (e.key === "t" || e.key === "T") {
        toggleTheme();
      }
    });
  }

  function resolveEpisodeFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const id = params.get("ep");
      if (id) {
        const found = episodes.find((e) => e.id === id);
        if (found) return found;
      }
    } catch (_) {}
    return episodes[0];
  }

  function normalizeEpisodes(list) {
    const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
    return (list || []).map((raw, idx) => {
      const id = raw.id || raw.date || `ep-${idx}`;
      let dateText = raw.dateText || "";
      let shortDate = raw.shortDate || "";
      if (!dateText && /^\d{4}-\d{2}-\d{2}$/.test(id)) {
        const [y, m, d] = id.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        dateText = `${y} 年 ${m} 月 ${d} 日 · 星期${weekdays[dt.getDay()]}`;
        shortDate = `${String(m).padStart(2, "0")}.${String(d).padStart(2, "0")}`;
      }
      const epNum = raw.ep || `EP ${String(list.length - idx).padStart(2, "0")}`;
      const transcript = (raw.transcript || []).map((ln) => ({
        speaker: (ln.speaker === "female" || ln.speaker === "xiaoyue") ? "female" : "male",
        ts: Number(ln.ts ?? ln.startSec ?? 0),
        text: ln.text || ""
      }));
      const totalDur = Number(raw.durationSec || 240);
      const topics = (raw.topics || []).map((tp, k) => {
        const fallbackTs = transcript.length
          ? transcript[Math.min(transcript.length - 1, Math.floor((k / Math.max(1, (raw.topics || []).length)) * transcript.length))].ts
          : 0;
        return {
          title: tp.title || "",
          ts: Number(tp.ts ?? fallbackTs),
          detail: tp.detail || (tp.sourceName ? `来源：${tp.sourceName}${tp.sourceUrl ? ` (${tp.sourceUrl})` : ""}` : "")
        };
      });
      return {
        ...raw,
        id,
        ep: epNum,
        dateText,
        shortDate,
        durationSec: totalDur,
        audioUrl: raw.audioUrl || `./audio/${epNum.replace(/\s+/g, "").toLowerCase()}.wav`,
        topics,
        transcript
      };
    });
  }

  // The static bundle is staged ahead of time. Only show released episodes.
  function released(list, now = Date.now()) {
    return list.filter(ep => !ep.publishAt || Date.parse(ep.publishAt) <= now);
  }

  async function fetchEpisodes() {
    const response = await fetch("./data/episodes.json?v=" + Date.now(), { cache: "no-store" });
    if (!response.ok) throw new Error("Episode list HTTP " + response.status);
    return normalizeEpisodes(await response.json());
  }

  function watchRelease(staged) {
    let timer;
    let checking = false;
    async function check() {
      if (checking) return;
      clearTimeout(timer);
      checking = true;
      const now = Date.now();
      // 08:00 UTC+8 is midnight UTC. Check again if a deployment is late.
      const day = new Date(now).toISOString().slice(0, 10);
      const next = Date.parse(day + "T00:00:00Z") + 86400000;
      try {
        if (!staged.length || staged[0].id < day) staged = await fetchEpisodes();
      } catch (error) {
        console.warn(error);
      } finally {
        checking = false;
      }
      const visible = released(staged);
      if (visible.length && (!episodes.length || visible[0].id > episodes[0].id)) {
        episodes = visible;
        const pinned = new URLSearchParams(window.location.search).has("ep");
        if (!currentEp || (!pinned && !engine.isPlaying && !engine.currentTime)) {
          renderEpisode(resolveEpisodeFromUrl());
        }
        renderArchive();
      }
      const pending = !episodes.length || episodes[0].id < day;
      timer = setTimeout(check, pending ? 60000 : Math.max(0, next - Date.now()));
    }
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) check();
    });
    check();
  }

  async function init() {
    syncThemeIcons();
    scrambleEyebrow();
    initScrollReveal();

    try {
      const savedLang = localStorage.getItem("signal_lang");
      if (savedLang && i18nDict[savedLang]) {
        currentLang = savedLang;
        $("langSelect").value = savedLang;
      }
    } catch (_) {}

    let staged = [];
    try {
      staged = episodes.length ? normalizeEpisodes(episodes) : await fetchEpisodes();
    } catch (error) {
      console.warn(error);
    }
    episodes = released(staged);
    currentEp = resolveEpisodeFromUrl();
    renderArchive();
    bindEvents();
    if (currentEp) {
      renderEpisode(currentEp, { pushUrl: false, autoPlay: false, startAt: 0 });
    }
    applyLanguage(currentLang);
    watchRelease(staged);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
