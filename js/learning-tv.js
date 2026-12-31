"use strict";

/* Public Learning TV playlist. This module does not require portal login. */
(() => {
  const root = document.getElementById("learningtv");
  if (!root) return;

  const config = window.JOAT_LEARNING_TV_CONFIG || {};
  const csvUrl = typeof config.csvUrl === "string" ? config.csvUrl : "";
  const refreshIntervalMs = Number(config.refreshIntervalMs) || 300000;

  const status = document.getElementById("learningstatus");
  const player = document.getElementById("learningplayer");
  const title = document.getElementById("learningtitle");
  const description = document.getElementById("learningdescription");
  const list = document.getElementById("learninglist");
  const search = document.getElementById("learningsearch");
  const previous = document.getElementById("learningprev");
  const next = document.getElementById("learningnext");
  const refresh = document.getElementById("learningrefresh");
  const soundButton = document.getElementById("learningSound");

  let lessons = [];
  let visibleLessons = [];
  let currentIndex = -1;
  let loading = false;

  function setStatus(message, kind = "info") {
    if (!status) return;
    status.textContent = message;
    status.dataset.type = kind;
  }

  function parseCsv(source) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;

    for (let i = 0; i < source.length; i += 1) {
      const char = source[i];
      if (quoted) {
        if (char === '"' && source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else if (char === '"') {
          quoted = false;
        } else {
          field += char;
        }
      } else if (char === '"') {
        quoted = true;
      } else if (char === ",") {
        row.push(field);
        field = "";
      } else if (char === "\n" || char === "\r") {
        if (char === "\r" && source[i + 1] === "\n") i += 1;
        row.push(field);
        if (row.some(value => value.trim() !== "")) rows.push(row);
        row = [];
        field = "";
      } else {
        field += char;
      }
    }

    row.push(field);
    if (row.some(value => value.trim() !== "")) rows.push(row);
    return rows;
  }

  function youtubeId(value) {
    const raw = String(value || "").trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;

    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      let candidate = "";
      if (host === "youtu.be") candidate = url.pathname.split("/").filter(Boolean)[0] || "";
      else if (["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)) {
        if (url.pathname === "/watch") candidate = url.searchParams.get("v") || "";
        else candidate = url.pathname.split("/").filter(Boolean).slice(-1)[0] || "";
      }
      return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : "";
    } catch {
      return "";
    }
  }

  function readLessons(csv) {
    const rows = parseCsv(csv);
    if (rows.length < 2) return [];
    const headers = rows[0].map(value => value.replace(/^\uFEFF/, "").trim().toLowerCase());
    const titleColumn = headers.indexOf("title");
    const linkColumn = headers.indexOf("link");
    if (titleColumn < 0 || linkColumn < 0) {
      throw new Error("The lesson list needs columns named Title and Link.");
    }

    const output = [];
    for (const row of rows.slice(1)) {
      const lessonTitle = String(row[titleColumn] || "").trim();
      const id = youtubeId(row[linkColumn]);
      if (!lessonTitle || !id) continue;
      if (!output.some(item => item.id === id)) output.push({ title: lessonTitle, id });
    }
    return output;
  }

  function playLesson(index) {
    if (!Number.isInteger(index) || index < 0 || index >= lessons.length) return;
    currentIndex = index;
    const lesson = lessons[index];
    title.textContent = lesson.title;
    description.textContent = `Lesson ${index + 1} of ${lessons.length}`;
    const origin = encodeURIComponent(window.location.origin);
    player.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(lesson.id)}?autoplay=1&playsinline=1&controls=1&rel=0&enablejsapi=1&origin=${origin}`;
    player.title = lesson.title;
    if (soundButton) {
      soundButton.disabled = false;
      soundButton.textContent = "Enable Sound";
    }
    renderList();
    previous.disabled = index <= 0;
    next.disabled = index >= lessons.length - 1;
  }

  function renderList() {
    if (!list) return;
    const query = String(search?.value || "").trim().toLowerCase();
    visibleLessons = lessons
      .map((lesson, index) => ({ ...lesson, index }))
      .filter(lesson => lesson.title.toLowerCase().includes(query));

    list.replaceChildren();
    if (!visibleLessons.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = lessons.length ? "No lessons match your search." : "No lessons are available yet.";
      list.appendChild(empty);
      return;
    }

    visibleLessons.forEach(lesson => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "learning-lesson";
      button.textContent = lesson.title;
      button.setAttribute("aria-current", lesson.index === currentIndex ? "true" : "false");
      button.addEventListener("click", () => playLesson(lesson.index));
      list.appendChild(button);
    });
  }

  async function loadPlaylist() {
    if (loading || !csvUrl) return;
    loading = true;
    refresh.disabled = true;
    if (!lessons.length) setStatus("Loading lessons…");

    try {
      const response = await fetch(csvUrl, { method: "GET", cache: "no-store" });
      if (!response.ok) throw new Error(`Playlist request failed (${response.status}).`);
      const csv = await response.text();
      const updated = readLessons(csv);
      if (!updated.length) throw new Error("No playable lessons were found in the lesson list.");

      const previousId = currentIndex >= 0 ? lessons[currentIndex]?.id : "";
      lessons = updated;
      const retainedIndex = previousId ? lessons.findIndex(item => item.id === previousId) : -1;
      const startIndex = retainedIndex >= 0 ? retainedIndex : 0;
      renderList();
      if (currentIndex < 0 || retainedIndex < 0) playLesson(startIndex);
      else {
        currentIndex = retainedIndex;
        title.textContent = lessons[currentIndex].title;
        description.textContent = `Lesson ${currentIndex + 1} of ${lessons.length}`;
        renderList();
        previous.disabled = currentIndex <= 0;
        next.disabled = currentIndex >= lessons.length - 1;
      }
      setStatus(`${lessons.length} lesson${lessons.length === 1 ? "" : "s"} ready.`, "success");
    } catch (error) {
      setStatus(
        lessons.length
          ? "The lesson list could not be refreshed. The available lessons are still ready to play."
          : "Learning TV could not load lessons right now. Please check your connection and try again.",
        "error"
      );
    } finally {
      loading = false;
      refresh.disabled = false;
    }
  }

  soundButton?.addEventListener("click", () => {
    if (!player?.contentWindow || currentIndex < 0) return;
    // YouTube IFrame Player API command: explicitly unmute and restore audible volume.
    player.contentWindow.postMessage(JSON.stringify({
      event: "command",
      func: "unMute",
      args: []
    }), "https://www.youtube-nocookie.com");
    player.contentWindow.postMessage(JSON.stringify({
      event: "command",
      func: "setVolume",
      args: [100]
    }), "https://www.youtube-nocookie.com");
    player.contentWindow.postMessage(JSON.stringify({
      event: "command",
      func: "playVideo",
      args: []
    }), "https://www.youtube-nocookie.com");
    soundButton.textContent = "Sound Enabled";
    soundButton.disabled = true;
  });

  previous?.addEventListener("click", () => playLesson(currentIndex - 1));
  next?.addEventListener("click", () => playLesson(currentIndex + 1));
  refresh?.addEventListener("click", loadPlaylist);
  search?.addEventListener("input", renderList);

  loadPlaylist();
  window.setInterval(() => {
    if (document.visibilityState === "visible") loadPlaylist();
  }, refreshIntervalMs);
})();
