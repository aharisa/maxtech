const state = {
  user: null,
  projects: [],
  marketplaceProjects: [],
  marketplaceQuery: "",
  marketplaceCategory: "",
  marketplaceMine: false,
  page: "feed",
  feedPosts: [],
  feedPage: 1,
  feedQuery: "",
  feedCategory: "",
  projectQuery: "",
  projectStatusFilter: "all",
  projectCategoryFilter: "",
  unreadNotifications: 0,
  notificationSocket: null,
  generalChatSocket: null,
  generalMessages: [],
  memberReturnPage: "feed",
  memberProfileId: null,
  typingSent: false,
  typingStopTimer: null,
  typingIndicatorTimer: null,
  socket: null,
  activeChatId: null,
  activeChatType: null,
  projectJoined: false,
  voice: {
    status: "idle",
    chatId: null,
    chatType: null,
    peerConnection: null,
    localStream: null,
    incomingOffer: null,
    pendingCandidates: [],
    muted: false
  },
  toastTimer: null
};
let adminUsersPage = 1;
let adminPostsPage = 1;
let passwordResetToken = "";
const projectCategories = ["Web Development", "Mobile Apps", "AI & Data", "Cybersecurity", "Design", "Business Tools", "Other"];
const voiceNote = {
  recorder: null,
  starting: false,
  stream: null,
  chunks: [],
  blob: null,
  previewUrl: null,
  timer: null,
  maxTimer: null,
  startedAt: 0,
  discarding: false
};
const MAX_VOICE_NOTE_MS = 120000;
const MAX_VOICE_NOTE_BYTES = 5 * 1024 * 1024;
const generalVoice = { recorder:null, stream:null, chunks:[], timer:null };

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  const response = await fetch(url, {
    ...options,
    credentials: "same-origin",
    headers
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong. Please try again.");
    error.code = data.code;
    throw error;
  }
  return data;
}

function notify(message, error = false) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.classList.remove("hidden");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.add("hidden"), 3200);
}

function activateAuthTab(tab) {
  $("#auth-tabs").classList.remove("hidden");
  document.querySelectorAll(".auth-tab").forEach((item) => item.classList.toggle("active", item === tab));
  const registering = tab.dataset.tab === "register";
  $("#login-panel").classList.toggle("hidden", registering);
  $("#register-panel").classList.toggle("hidden", !registering);
  ["forgot-panel", "reset-panel", "verify-panel"].forEach((id) => $(`#${id}`).classList.add("hidden"));
}

function showAuthPanel(panelId) {
  $("#auth-tabs").classList.add("hidden");
  ["login-panel", "register-panel", "forgot-panel", "reset-panel", "verify-panel"].forEach((id) => {
    $(`#${id}`).classList.toggle("hidden", id !== panelId);
  });
}

function showAuth() {
  $("#auth-screen").classList.remove("hidden");
  $("#app-screen").classList.add("hidden");
  activateAuthTab($('.auth-tab[data-tab="login"]'));
  closeProjectChat();
  if (state.notificationSocket) state.notificationSocket.disconnect();
  state.notificationSocket = null;
}

function showApp() {
  $("#auth-screen").classList.add("hidden");
  $("#app-screen").classList.remove("hidden");
  $("#header-name").textContent = state.user.name;
  $("#header-role").textContent = state.user.role;
  connectNotificationSocket();
  renderNav();
  loadPage();
}

function connectNotificationSocket() {
  if (state.notificationSocket) state.notificationSocket.disconnect();
  const socket = io();
  state.notificationSocket = socket;
  socket.on("new-notification", (notification) => {
    state.unreadNotifications += 1;
    renderNav();
    if (state.page === "notifications") loadNotifications().catch((error) => notify(error.message, true));
    if (state.page === "messages" && !state.activeChatId && $("#direct-conversations") && notification?.type === "marketplace_inquiry") {
      loadDirectConversations().catch((error) => notify(error.message, true));
    }
  });
  api("/api/notifications?summary=1")
    .then(({ unreadCount }) => {
      state.unreadNotifications = unreadCount;
      renderNav();
    })
    .catch((error) => notify(error.message, true));
}

function renderNav() {
  const items = [
    { id: "feed", label: "Home" },
    ...(state.user.role === "learner"
      ? [{ id: "learn", label: "Learning hub" }]
      : [{ id: "projects", label: state.user.role === "client" ? "My projects" : "Explore projects" },
        ...(state.user.role === "programmer" ? [{ id: "learn", label: "Learning hub" }] : [])]),
    { id: "marketplace", label: "Marketplace" },
    { id: "saved", label: "Saved" },
    { id: "notifications", label: "Notifications", badge: state.unreadNotifications },
    { id: "messages", label: "Messages" },
    { id: "general-chat", label: "General chat" },
    { id: "profile", label: "My profile" }
  ];
  if (state.user.isAdmin) items.push({ id: "admin", label: "Admin" });
  const icons = { feed: "⌂", projects: "▦", learn: "⌘", marketplace: "◇", saved: "☆", notifications: "♧", messages: "✉", "general-chat": "◎", profile: "◉", admin: "⚙" };
  const mobileLabels = { projects: "Projects", learn: "Learn", marketplace: "Market", saved: "Saved", notifications: "Alerts", messages: "Chat", "general-chat": "Community", profile: "Profile", admin: "Admin" };
  const links = items.map((item) => `<button class="nav-link ${state.page === item.id ? "active" : ""}" data-page="${item.id}" aria-label="${esc(item.label)}${item.badge ? ` (${item.badge})` : ""}" aria-current="${state.page === item.id ? "page" : "false"}"><span class="nav-link-icon" aria-hidden="true">${icons[item.id]}</span><span class="nav-link-label"><span class="nav-label-full">${esc(item.label)}</span><span class="nav-label-short">${mobileLabels[item.id] || esc(item.label)}</span></span>${item.badge ? `<span class="nav-count">${item.badge}</span>` : ""}</button>`).join("");
  $("#desktop-nav").innerHTML = links;
  $("#mobile-nav").style.setProperty("--nav-count", items.length);
  $("#mobile-nav").innerHTML = links;
  document.querySelectorAll("[data-page]").forEach((button) => {
    button.addEventListener("click", () => {
      closeProjectChat();
      leaveGeneralChat();
      state.page = button.dataset.page;
      renderNav();
      loadPage();
    });
  });
}

function dateLabel(date) {
  return new Date(`${date}Z`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function projectCard(project) {
  const clientView = state.user.role === "client";
  const assigned = project.status === "assigned";
  const completed = Boolean(project.completed_at);
  const tags = (project.skills || "").split(",").map((tag) => tag.trim()).filter(Boolean).slice(0, 4);
  return `<article class="surface project-card p-5 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="tag">${esc(project.category || "Other")}</span>
      <span class="status-pill ${assigned ? "assigned" : ""}">${completed ? "Completed" : assigned ? "In progress" : "Open project"}</span>
      <span class="text-xs text-slate-400">${dateLabel(project.created_at)}</span>
    </div>
    <h3 class="font-display mt-4 text-xl font-extrabold tracking-tight">${esc(project.title)}</h3>
    <p class="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-500">${esc(project.description)}</p>
    <div class="mt-4 flex flex-wrap gap-2">${tags.map((tag) => `<span class="tag">${esc(tag)}</span>`).join("")}</div>
    <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
      <div class="text-xs text-slate-500">${clientView ? `${project.interest_count} interested` : `Posted by ${esc(project.client_name)}`}${project.budget ? ` · ${esc(project.budget)}` : ""}</div>
      ${clientView
        ? `<div class="flex flex-wrap items-center gap-2">${assigned ? `<span class="text-xs font-semibold text-violet-700">Matched with ${esc(project.programmer_name || "a programmer")}</span><button class="quiet-button" data-workspace="${project.id}">Workspace</button><button class="quiet-button" data-chat="${project.id}">Open chat</button>` : `<button class="primary-button !px-3 !py-2 !text-xs" data-interests="${project.id}">Review interest (${project.interest_count})</button>`}</div>`
        : assigned ? `<div class="flex gap-2"><button class="quiet-button" data-workspace="${project.id}">Workspace</button><button class="quiet-button" data-chat="${project.id}">Open chat</button></div>` : project.has_interest
          ? `<span class="text-xs font-bold text-emerald-700">Interest sent ✓</span>`
          : `<button class="primary-button !px-3 !py-2 !text-xs" data-interest="${project.id}">Express interest <span>→</span></button>`}
    </div>
  </article>`;
}

function projectResults() {
  if (!state.projects.length) {
    const isClient = state.user.role === "client";
    return `<div class="empty-state mt-7"><div class="text-3xl">✳</div><h3 class="mt-3 font-display font-extrabold">${isClient ? "Your next big idea starts here" : "No open projects just yet"}</h3><p class="mt-1 text-sm text-slate-500">${isClient ? "Post your first project and meet the right people." : "Check back soon — new ideas are always in the works."}</p></div>`;
  }
  const query = state.projectQuery.trim().toLowerCase();
  const filtered = state.projects.filter((project) => {
    const matchesStatus = state.projectStatusFilter === "all" ||
      (state.projectStatusFilter === "completed" ? Boolean(project.completed_at) : !project.completed_at && project.status === state.projectStatusFilter);
    const searchable = `${project.title} ${project.description} ${project.client_name} ${project.skills} ${project.category}`.toLowerCase();
    const matchesCategory = !state.projectCategoryFilter || project.category === state.projectCategoryFilter;
    return matchesStatus && matchesCategory && searchable.includes(query);
  });
  if (!filtered.length) {
    return `<div class="empty-state mt-4"><h3 class="font-display font-extrabold">No matching projects</h3><p class="mt-1 text-sm text-slate-500">Try another search or status filter.</p></div>`;
  }
  return `<div class="mt-4 grid gap-4 lg:grid-cols-2">${filtered.map(projectCard).join("")}</div>`;
}

function projectsPage() {
  const isClient = state.user.role === "client";
  const openCount = state.projects.filter((project) => project.status === "open").length;
  const assignedCount = state.projects.filter((project) => project.status === "assigned").length;
  const overview = `<div class="dashboard-stats mt-7">
    <article class="stat-card"><span class="stat-icon violet">▤</span><div><div class="stat-value">${state.projects.length}</div><div class="stat-label">Total projects</div></div></article>
    <article class="stat-card"><span class="stat-icon green">↗</span><div><div class="stat-value">${openCount}</div><div class="stat-label">Open projects</div></div></article>
    <article class="stat-card"><span class="stat-icon blue">✓</span><div><div class="stat-value">${assignedCount}</div><div class="stat-label">Matched projects</div></div></article>
  </div>`;
  const filters = `<div class="project-toolbar mt-7">
    <label class="project-search"><span aria-hidden="true">⌕</span><input id="project-search" type="search" value="${esc(state.projectQuery)}" placeholder="Search projects, skills, or clients" aria-label="Search projects"></label>
    <label class="project-filter-label"><span>Status</span><select id="project-status"><option value="all" ${state.projectStatusFilter === "all" ? "selected" : ""}>All projects</option><option value="open" ${state.projectStatusFilter === "open" ? "selected" : ""}>Open</option><option value="assigned" ${state.projectStatusFilter === "assigned" ? "selected" : ""}>Matched</option><option value="completed" ${state.projectStatusFilter === "completed" ? "selected" : ""}>Completed</option></select></label>
    <label class="project-filter-label"><span>Category</span><select id="project-category"><option value="">All categories</option>${projectCategories.map((category) => `<option value="${esc(category)}" ${state.projectCategoryFilter === category ? "selected" : ""}>${esc(category)}</option>`).join("")}</select></label>
  </div>`;
  const composer = isClient ? `<form id="project-form" class="surface mt-7 p-5 sm:p-6">
    <div class="section-kicker">Have something in mind?</div>
    <h2 class="font-display mt-2 text-xl font-extrabold">Post a project</h2>
    <div class="mt-4 grid gap-3 sm:grid-cols-2">
      <label class="field-label sm:col-span-2">Project title<input name="title" maxlength="100" placeholder="e.g. A booking platform for local studios" required></label>
      <label class="field-label sm:col-span-2">What do you need built?<textarea name="description" rows="4" maxlength="3000" placeholder="Share the problem, your idea, and what success looks like…" required></textarea></label>
      <label class="field-label">Skills you’re looking for<input name="skills" maxlength="200" placeholder="React, API development"></label>
      <label class="field-label">Category<select name="category">${projectCategories.map((category) => `<option value="${esc(category)}">${esc(category)}</option>`).join("")}</select></label>
      <label class="field-label">Budget or project range<input name="budget" maxlength="60" placeholder="e.g. $500–$1,000 or negotiable"></label>
    </div>
    <button class="primary-button mt-4" type="submit">Publish project <span>→</span></button>
  </form>` : "";
  return `<div class="flex flex-wrap items-end justify-between gap-4"><div><div class="section-kicker">${isClient ? "Your workspace" : "The project board"}</div><h1 class="page-heading mt-2">${isClient ? "Your projects" : "Find your next project"}</h1><p class="mt-2 text-sm text-slate-500">${isClient ? "Keep your projects moving and meet the people behind the skills." : "Explore ideas from clients and raise your hand for a good fit."}</p></div>${!isClient ? `<span class="tag !px-3 !py-2">${state.projects.length} ${state.projects.length === 1 ? "project" : "projects"} available</span>` : ""}</div>${overview}${composer}${filters}<div id="project-results">${projectResults()}</div>`;
}

function feedPostCard(post, adminView = false) {
  const picture = post.avatarUrl
    ? `<img class="feed-avatar" src="${esc(post.avatarUrl)}" alt="">`
    : `<div class="feed-avatar feed-avatar-fallback">${esc(post.name.charAt(0).toUpperCase())}</div>`;
  const removed = Boolean(post.deletedAt);
  return `<article class="surface feed-post p-5 sm:p-6">
    <header class="flex items-center gap-3"><button class="feed-author-button" data-open-member="${post.userId}" type="button">${picture}<span class="min-w-0 text-left"><strong class="block truncate text-sm">${esc(post.name)}</strong><small class="block text-xs capitalize text-slate-400">${esc(post.role)} · ${new Date(`${post.createdAt}Z`).toLocaleString()}</small></span></button><span class="tag">${esc(post.category || "Update")}</span>
      ${!removed && (Number(post.userId) === Number(state.user.id) || state.user.isAdmin) ? `<button class="quiet-button feed-delete-button" data-post-id="${post.id}" type="button">Delete</button>` : ""}
    </header>
    ${removed ? `<p class="mt-4 text-sm italic text-slate-400">This post was removed.</p>` : `${post.body ? `<p class="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-700">${esc(post.body)}</p>` : ""}${post.projectUrl ? `<a class="feed-project-link mt-4" href="${esc(post.projectUrl)}" target="_blank" rel="noopener noreferrer"><span>↗</span><span class="min-w-0"><strong>Project link</strong><small class="block truncate">${esc(post.projectUrl)}</small></span></a>` : ""}${post.imageUrl ? `<img class="feed-image mt-4" src="${esc(post.imageUrl)}" alt="Image shared by ${esc(post.name)}" loading="lazy">` : ""}`}
    ${!removed ? `<div class="post-actions mt-4"><button class="post-action ${post.myReaction ? "selected" : ""}" data-post-reaction="${post.id}" type="button" aria-pressed="${Boolean(post.myReaction)}">${post.myReaction === "like" ? "Liked" : "Like"} <span>${post.reactionCount || 0}</span></button><button class="post-action" data-post-comments="${post.id}" type="button">Comments <span>${post.commentCount || 0}</span></button><button class="post-action" data-post-save="${post.id}" type="button">${post.isSaved ? "Saved" : "Save"}</button></div><section id="comments-${post.id}" class="post-comments hidden" aria-label="Post comments"><div id="comments-list-${post.id}" class="grid gap-3"></div><form class="post-comment-form" data-comment-form="${post.id}"><input type="hidden" name="parentId"><label class="sr-only" for="comment-body-${post.id}">Write a comment</label><textarea id="comment-body-${post.id}" name="body" rows="2" maxlength="1000" placeholder="Add a thoughtful comment…" required></textarea><div class="comment-compose-footer"><span class="comment-reply-context"></span><button class="primary-button !px-3 !py-2 !text-xs" type="submit">Comment</button></div></form></section>` : ""}
  </article>`;
}

function feedPage() {
  return `<section class="home-hero"><div><div class="section-kicker !text-white/75">Maxtech community</div><h1 class="font-display mt-2 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">Build in public. Find your people.</h1><p class="mt-3 max-w-2xl text-sm leading-6 text-white/80">Share progress, discover interesting projects, and learn alongside people who build.</p><a class="home-hero-link mt-5" href="#feed-composer">Share an update <span>→</span></a></div><div id="home-stats" class="home-stat-row"><span>Loading community…</span></div></section>
  <div class="feed-layout mt-7">
    <section class="feed-main"><div class="flex flex-wrap items-end justify-between gap-3"><div><div class="section-kicker">The Maxtech community</div><h2 class="page-heading mt-2">Community feed</h2></div><button id="clear-feed-search" class="quiet-button" type="button">Clear filters</button></div>
      <form id="feed-search-form" class="feed-search-form mt-4"><label class="project-search"><span aria-hidden="true">⌕</span><input id="feed-search" name="q" type="search" maxlength="100" placeholder="Search posts, people, or ideas" value="${esc(state.feedQuery)}" aria-label="Search community posts"></label><label class="project-filter-label"><span>Topic</span><select id="feed-category" name="category"><option value="">All topics</option>${["Update", "Showcase", "Question", "Opportunity"].map((category) => `<option value="${category}" ${state.feedCategory === category ? "selected" : ""}>${category}</option>`).join("")}</select></label><button class="primary-button !px-4 !py-2 !text-xs" type="submit">Search</button></form>
      <form id="feed-form" class="surface feed-composer mt-5 p-5 sm:p-6">
        <label class="field-label">What are you working on?<textarea name="body" rows="3" maxlength="2000" placeholder="Share an update, idea, or ask the community…"></textarea></label>
        <label class="field-label mt-3">Project link (optional)<input name="projectUrl" type="url" maxlength="2048" placeholder="https://example.com/project"></label>
        <div class="feed-composer-footer mt-4"><label class="field-label feed-category-label">Post topic<select name="category">${["Update", "Showcase", "Question", "Opportunity"].map((category) => `<option value="${category}">${category}</option>`).join("")}</select></label><label class="image-attach-button"><span aria-hidden="true">▧</span> Add image<input name="image" type="file" accept="image/jpeg,image/png,image/webp"></label><span class="text-xs text-slate-400">JPEG, PNG, or WebP · up to 2 MB · no video</span><button class="primary-button" type="submit">Share post</button></div>
      </form>
      <div id="feed-posts" data-post-list class="mt-5 grid gap-4"></div>
      <div id="feed-pagination" class="pagination-controls"></div>
    </section>
    <aside id="home-spotlight" class="feed-sidebar grid gap-4"><section class="surface home-widget p-5"><div class="section-kicker">Loading</div><h2 class="font-display mt-2 text-lg font-extrabold">Your community, at a glance</h2><p class="mt-2 text-sm text-slate-500">Finding fresh projects, skills, and people…</p></section></aside>
  </div>`;
}

function messagesPage() {
  return `<div><div class="section-kicker">Private conversations</div><h1 class="page-heading mt-2">Messages</h1><p class="mt-2 text-sm text-slate-500">Your private conversations with administrators and marketplace contacts.</p></div><section id="direct-conversations" class="surface mt-6 divide-y divide-slate-100 p-4 sm:p-6"><p class="text-sm text-slate-500">Loading conversations…</p></section>`;
}

function generalChatPage(){return `<h1 class="page-heading">General Chat</h1><section class="surface chat-box mt-5 max-w-3xl"><div id="general-chat-messages" class="chat-messages" role="log" aria-live="polite"></div><form id="general-chat-form" class="chat-form"><label class="image-attach-button">Image<input name="image" type="file" accept="image/jpeg,image/png,image/webp"></label><input name="body" maxlength="2000" placeholder="Write a message"><button type="submit">Send</button></form><button id="general-record-button" type="button">Record voice note</button><span id="general-voice-status">2 min / 5 MB</span></section>`;}
function renderGeneralMessage(m){let mine=Number(m.senderId)===Number(state.user.id);return `<article class="chat-message ${mine?"mine":""}"><div class="chat-meta">${mine?"You":esc(m.senderName)} - ${esc(m.createdAt)}</div>${m.deletedAt?"Message deleted":`${m.body?`<p>${esc(m.body)}</p>`:""}${m.imageUrl?`<img class="chat-image" src="${esc(m.imageUrl)}">`:""}${m.audioUrl?`<audio src="${esc(m.audioUrl)}" controls></audio>`:""}${mine&&m.body?`<button data-general-edit="${m.id}">Edit</button>`:""}${mine||state.user.isAdmin?`<button data-general-delete="${m.id}">Delete</button>`:""}`}</article>`;}
function updateGeneralMessage(m){let i=state.generalMessages.findIndex(x=>x.id===m.id);if(i<0)state.generalMessages.push(m);else state.generalMessages[i]=m;state.generalMessages.sort((a,b)=>a.id-b.id);let l=$("#general-chat-messages");if(l)l.innerHTML=state.generalMessages.map(renderGeneralMessage).join("");}
async function loadGeneralChat(){let f=$("#general-chat-form"),l=$("#general-chat-messages");f.onsubmit=sendGeneralMessage;l.onclick=generalMessageAction;$("#general-record-button").onclick=toggleGeneralVoiceRecording;let r=await api("/api/messages/general");if(state.page!=="general-chat")return;state.generalMessages=r.messages;l.innerHTML=state.generalMessages.map(renderGeneralMessage).join("");let s=io();state.generalChatSocket=s;s.on("connect_error",e=>notify(e.message,true));s.on("connect",()=>s.emit("join-general-chat",r=>{if(r&&r.error)notify(r.error,true);}));["new-general-message","general-message-updated","general-message-deleted"].forEach(n=>s.on(n,updateGeneralMessage));}
async function sendGeneralMessage(e){e.preventDefault();const f=e.currentTarget,im=f.elements.image.files[0];if(!f.elements.body.value.trim()&&!im)return notify("Write a message or attach an image.",true);if(im&&im.size>2097152)return notify("Images may not exceed 2 MB.",true);const b=f.querySelector("button[type=submit]");b.disabled=true;try{const r=await api("/api/messages/general",{method:"POST",body:new FormData(f)});updateGeneralMessage(r.message);f.reset();}catch(x){notify(x.message,true);}finally{b.disabled=false;}}async function generalMessageAction(e){let edit=e.target.closest("[data-general-edit]"),del=e.target.closest("[data-general-delete]"),id=(edit||del)?.dataset[edit?"generalEdit":"generalDelete"],m=state.generalMessages.find(x=>x.id===Number(id));if(!m)return;if(edit){let body=prompt("Edit message",m.body);if(body){let r=await api(`/api/messages/general/${m.id}`,{method:"PATCH",body:JSON.stringify({body})});updateGeneralMessage(r.message);}}else if(confirm("Delete this message?")){let r=await api(`/api/messages/general/${m.id}`,{method:"DELETE"});updateGeneralMessage(r.message);}}
async function toggleGeneralVoiceRecording(){
  if(generalVoice.recorder&&generalVoice.recorder.state==="recording"){generalVoice.recorder.stop();return;}
  if(!window.isSecureContext||!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia||!window.MediaRecorder)return notify("Voice requires HTTPS and microphone access.",true);
  const button=$("#general-record-button"),status=$("#general-voice-status");let stream;button.disabled=true;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:true});if(state.page!=="general-chat"){stream.getTracks().forEach(t=>t.stop());return;}const mime=voiceNoteMimeType(),rec=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);generalVoice.stream=stream;generalVoice.recorder=rec;generalVoice.chunks=[];rec.ondataavailable=e=>{if(e.data.size)generalVoice.chunks.push(e.data);};rec.onstop=async()=>{clearTimeout(generalVoice.timer);stream.getTracks().forEach(t=>t.stop());generalVoice.stream=null;generalVoice.recorder=null;button.textContent="Record voice note";button.classList.remove("recording");const blob=new Blob(generalVoice.chunks,{type:rec.mimeType||generalVoice.chunks[0]?.type||"audio/webm"});generalVoice.chunks=[];if(blob.size>MAX_VOICE_NOTE_BYTES){status.textContent="Voice note exceeds 5 MB.";return notify(status.textContent,true);}if(!blob.size)return;const form=new FormData();form.append("audio",blob,"voice-note.webm");button.disabled=true;status.textContent="Sending voice note";try{const result=await api("/api/messages/general/voice",{method:"POST",body:form});updateGeneralMessage(result.message);status.textContent="Voice note sent";}catch(error){notify(error.message,true);status.textContent="Voice note failed to send";}finally{if(state.page==="general-chat")button.disabled=false;}};rec.onerror=()=>notify("Voice recording failed.",true);rec.start();button.disabled=false;button.textContent="Stop recording";button.classList.add("recording");status.textContent="Recording";generalVoice.timer=setTimeout(()=>{if(generalVoice.recorder&&generalVoice.recorder.state==="recording")generalVoice.recorder.stop();},MAX_VOICE_NOTE_MS);}catch(error){if(stream)stream.getTracks().forEach(t=>t.stop());generalVoice.stream=null;generalVoice.recorder=null;button.textContent="Record voice note";status.textContent="Microphone access required";notify(error.message,true);if(state.page==="general-chat")button.disabled=false;}
}
function leaveGeneralChat(){state.generalChatSocket?.disconnect();state.generalChatSocket=null;clearTimeout(generalVoice.timer);if(generalVoice.recorder&&generalVoice.recorder.state!=="inactive"){generalVoice.recorder.onstop=null;generalVoice.recorder.stop();}generalVoice.stream?.getTracks().forEach(t=>t.stop());generalVoice.recorder=null;generalVoice.stream=null;}
async function loadDirectConversations() {
  const { conversations } = await api("/api/messages/direct");
  $("#direct-conversations").innerHTML = conversations.length
    ? conversations.map((conversation) => {
      const picture = conversation.avatarUrl
        ? `<img class="feed-avatar" src="${esc(conversation.avatarUrl)}" alt="">`
        : `<div class="feed-avatar feed-avatar-fallback">${esc(conversation.name.charAt(0).toUpperCase())}</div>`;
      const context = conversation.kind === "marketplace" && conversation.listingTitle
        ? `<small class="block truncate text-xs text-emerald-700">Project: ${esc(conversation.listingTitle)}</small>`
        : "";
      return `<button class="direct-conversation-row" data-conversation-id="${conversation.id}" type="button"><span class="flex min-w-0 items-center gap-3">${picture}<span class="min-w-0 text-left"><strong class="block truncate text-sm">${esc(conversation.name)}</strong>${context}<small class="block truncate text-xs text-slate-500">${esc(conversation.lastMessage)}</small></span></span><span class="text-xs capitalize text-slate-400">${esc(conversation.role)}</span></button>`;
    }).join("")
    : `<div class="empty-state"><h2 class="font-display font-extrabold">No conversations yet</h2><p class="mt-1 text-sm text-slate-500">Contact a developer from the Marketplace or wait for an administrator message.</p></div>`;
  document.querySelectorAll("[data-conversation-id]").forEach((button) => {
    button.addEventListener("click", () => openDirectChat(Number(button.dataset.conversationId)));
  });
}

function renderGeneralMessage(m){let mine=Number(m.senderId)===Number(state.user.id);return `<article class="chat-message ${mine?"mine":""}"><div class="chat-meta">${mine?"You":esc(m.senderName)} - ${esc(m.createdAt)}</div>${m.deletedAt?"Message deleted":`${m.body?`<p>${esc(m.body)}</p>`:""}${m.imageUrl?`<img class="chat-image" src="${esc(m.imageUrl)}">`:""}${m.audioUrl?`<audio src="${esc(m.audioUrl)}" controls></audio>`:""}${mine&&m.body?`<button data-general-edit="${m.id}">Edit</button>`:""}${mine||state.user.isAdmin?`<button data-general-delete="${m.id}">Delete</button>`:""}`}</article>`;}
function updateGeneralMessage(m){let i=state.generalMessages.findIndex(x=>x.id===m.id);if(i<0)state.generalMessages.push(m);else state.generalMessages[i]=m;state.generalMessages.sort((a,b)=>a.id-b.id);let l=$("#general-chat-messages");if(l)l.innerHTML=state.generalMessages.map(renderGeneralMessage).join("");}
async function loadGeneralChat(){let f=$("#general-chat-form"),l=$("#general-chat-messages");f.onsubmit=sendGeneralMessage;l.onclick=generalMessageAction;$("#general-record-button").onclick=toggleGeneralVoiceRecording;let r=await api("/api/messages/general");if(state.page!=="general-chat")return;state.generalMessages=r.messages;l.innerHTML=state.generalMessages.map(renderGeneralMessage).join("");let s=io();state.generalChatSocket=s;s.on("connect_error",e=>notify(e.message,true));s.on("connect",()=>s.emit("join-general-chat",r=>{if(r&&r.error)notify(r.error,true);}));["new-general-message","general-message-updated","general-message-deleted"].forEach(n=>s.on(n,updateGeneralMessage));}
async function sendGeneralMessage(e){e.preventDefault();let f=e.currentTarget;if(!f.elements.body.value.trim()&&!f.elements.image.files[0])return;let r=await api("/api/messages/general",{method:"POST",body:new FormData(f)});updateGeneralMessage(r.message);f.reset();}
async function generalMessageAction(e){let edit=e.target.closest("[data-general-edit]"),del=e.target.closest("[data-general-delete]"),id=(edit||del)?.dataset[edit?"generalEdit":"generalDelete"],m=state.generalMessages.find(x=>x.id===Number(id));if(!m)return;if(edit){let body=prompt("Edit message",m.body);if(body){let r=await api(`/api/messages/general/${m.id}`,{method:"PATCH",body:JSON.stringify({body})});updateGeneralMessage(r.message);}}else if(confirm("Delete this message?")){let r=await api(`/api/messages/general/${m.id}`,{method:"DELETE"});updateGeneralMessage(r.message);}}
async function toggleGeneralVoiceRecording(){if(generalVoice.recorder?.state==="recording")return generalVoice.recorder.stop();if(!window.isSecureContext||!navigator.mediaDevices||!window.MediaRecorder)return notify("Voice requires HTTPS and microphone access.",true);let b=$("#general-record-button");try{let stream=await navigator.mediaDevices.getUserMedia({audio:true}),mime=voiceNoteMimeType(),rec=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);generalVoice.stream=stream;generalVoice.recorder=rec;generalVoice.chunks=[];rec.ondataavailable=e=>{if(e.data.size)generalVoice.chunks.push(e.data);};rec.onstop=async()=>{clearTimeout(generalVoice.timer);stream.getTracks().forEach(t=>t.stop());generalVoice.recorder=null;b.textContent="Record voice note";let blob=new Blob(generalVoice.chunks,{type:rec.mimeType||"audio/webm"});generalVoice.chunks=[];if(blob.size>MAX_VOICE_NOTE_BYTES)return notify("Voice note exceeds 5 MB.",true);let f=new FormData();f.append("audio",blob,"voice-note.webm");try{let r=await api("/api/messages/general/voice",{method:"POST",body:f});updateGeneralMessage(r.message);}catch(e){notify(e.message,true);}};rec.start();b.textContent="Stop recording";generalVoice.timer=setTimeout(()=>generalVoice.recorder?.stop(),MAX_VOICE_NOTE_MS);}catch(e){notify(e.message,true);}}
function leaveGeneralChat(){state.generalChatSocket?.disconnect();state.generalChatSocket=null;clearTimeout(generalVoice.timer);if(generalVoice.recorder&&generalVoice.recorder.state!=="inactive"){generalVoice.recorder.onstop=null;generalVoice.recorder.stop();}generalVoice.stream?.getTracks().forEach(t=>t.stop());generalVoice.recorder=null;generalVoice.stream=null;}
function marketplaceProjectCard(project) {
  const picture = project.ownerAvatarUrl
    ? `<img class="feed-avatar" src="${esc(project.ownerAvatarUrl)}" alt="">`
    : `<div class="feed-avatar feed-avatar-fallback">${esc(project.ownerName.charAt(0).toUpperCase())}</div>`;
  const own = Number(project.ownerId) === Number(state.user.id);
  const skills = project.skills.split(",").map((skill) => skill.trim()).filter(Boolean);
  const action = own
    ? `<button class="quiet-button" data-marketplace-remove="${project.id}" type="button">Remove listing</button>`
    : state.user.role === "client"
      ? `<button class="primary-button" data-marketplace-contact="${project.id}" type="button">Contact developer <span>→</span></button>`
      : `<span class="text-xs text-slate-400">Client inquiries only</span>`;
  return `<article class="surface marketplace-card p-5 sm:p-6">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">${picture}<span class="min-w-0"><strong class="block truncate text-sm">${esc(project.ownerName)}</strong><small class="block truncate text-xs text-slate-500">${esc(project.ownerHeadline || "Independent developer")}</small></span></div>
      <span class="tag">${esc(project.category)}</span>
    </header>
    <div class="mt-5 flex flex-wrap items-start justify-between gap-3"><h2 class="font-display text-xl font-extrabold">${esc(project.title)}</h2><strong class="marketplace-price">${esc(project.price)}</strong></div>
    <p class="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-600">${esc(project.description)}</p>
    ${skills.length ? `<div class="mt-4 flex flex-wrap gap-2">${skills.map((skill) => `<span class="tag">${esc(skill)}</span>`).join("")}</div>` : ""}
    <a class="marketplace-project-link mt-5" href="${esc(project.projectUrl)}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">↗</span><span class="min-w-0"><strong>View project</strong><small class="block truncate">${esc(project.projectUrl)}</small></span></a>
    <footer class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4"><small class="text-xs text-slate-400">Listed ${dateLabel(project.createdAt)}</small>${action}</footer>
  </article>`;
}

function marketplacePage() {
  const programmer = state.user.role === "programmer";
  const showComposer = programmer;
  const composer = showComposer ? `<form id="marketplace-project-form" class="surface mt-6 p-5 sm:p-6">
    <div class="section-kicker">Showcase your work</div><h2 class="font-display mt-2 text-xl font-extrabold">List a developer project</h2>
    <p class="mt-1 text-sm text-slate-500">Share a live demo or project page and set the price clients will see. No payments are processed here.</p>
    <div class="mt-4 grid gap-3 sm:grid-cols-2">
      <label class="field-label sm:col-span-2">Project title<input name="title" maxlength="100" required placeholder="e.g. Inventory dashboard for small retailers"></label>
      <label class="field-label sm:col-span-2">Description<textarea name="description" rows="3" maxlength="3000" required placeholder="What does it do, and who is it for?"></textarea></label>
      <label class="field-label sm:col-span-2">Demo or project link<input name="projectUrl" type="url" maxlength="2048" required placeholder="https://example.com"></label>
      <label class="field-label">Price<input name="price" maxlength="100" required placeholder="e.g. $250 USD or negotiable"></label>
      <label class="field-label">Category<select name="category">${projectCategories.map((category) => `<option value="${esc(category)}">${esc(category)}</option>`).join("")}</select></label>
      <label class="field-label sm:col-span-2">Skills or technologies<input name="skills" maxlength="200" placeholder="React, Node.js, SQLite"></label>
    </div>
    <button class="primary-button mt-4" type="submit">Publish listing <span>→</span></button>
  </form>` : "";
  const scope = programmer ? `<div class="marketplace-scope mt-6" role="group" aria-label="Marketplace listing view"><button class="${state.marketplaceMine ? "" : "active"}" data-marketplace-scope="all" type="button" aria-pressed="${!state.marketplaceMine}">Browse projects</button><button class="${state.marketplaceMine ? "active" : ""}" data-marketplace-scope="mine" type="button" aria-pressed="${state.marketplaceMine}">My listings</button></div>` : "";
  const filters = `<form id="marketplace-search-form" class="project-toolbar mt-5"><label class="project-search"><span aria-hidden="true">⌕</span><input name="q" type="search" maxlength="100" value="${esc(state.marketplaceQuery)}" placeholder="Search projects, skills, or developers" aria-label="Search marketplace"></label><label class="project-filter-label"><span>Category</span><select name="category"><option value="">All categories</option>${projectCategories.map((category) => `<option value="${esc(category)}" ${state.marketplaceCategory === category ? "selected" : ""}>${esc(category)}</option>`).join("")}</select></label><button class="primary-button !px-4 !py-2 !text-xs" type="submit">Search</button></form>`;
  const empty = state.marketplaceMine
    ? `<div class="empty-state"><h2 class="font-display font-extrabold">No active listings yet</h2><p class="mt-1 text-sm text-slate-500">Browse the marketplace or publish a project from the Browse projects tab.</p></div>`
    : `<div class="empty-state"><h2 class="font-display font-extrabold">No projects found</h2><p class="mt-1 text-sm text-slate-500">Try another search or category. New developer projects will appear here.</p></div>`;
  return `<section class="marketplace-hero"><div><div class="section-kicker !text-white/75">Maxtech marketplace</div><h1 class="font-display mt-2 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">Discover projects built by developers.</h1><p class="mt-3 max-w-2xl text-sm leading-6 text-white/80">Preview work, compare the posted prices, and privately contact a developer to discuss a project.</p></div><span class="marketplace-hero-mark" aria-hidden="true">◇</span></section>
    ${programmer ? scope : ""}${composer}${filters}
    <div id="marketplace-listings" class="mt-5 grid gap-4 lg:grid-cols-2">${state.marketplaceProjects.length ? state.marketplaceProjects.map(marketplaceProjectCard).join("") : empty}</div>`;
}

async function loadMarketplaceProjects() {
  const params = new URLSearchParams({
    q: state.marketplaceQuery,
    category: state.marketplaceCategory,
    ...(state.marketplaceMine ? { mine: "1" } : {})
  });
  const { projects } = await api(`/api/marketplace/projects?${params}`);
  state.marketplaceProjects = projects;
}

function bindMarketplaceActions() {
  $("#marketplace-search-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    state.marketplaceQuery = String(form.get("q") || "").trim();
    state.marketplaceCategory = String(form.get("category") || "");
    await loadPage();
  });
  $("#marketplace-project-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api("/api/marketplace/projects", {
        method: "POST",
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      state.marketplaceMine = true;
      state.marketplaceQuery = "";
      state.marketplaceCategory = "";
      notify("Your project is live in the marketplace.");
      await loadPage();
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  });
  document.querySelectorAll("[data-marketplace-scope]").forEach((button) => button.addEventListener("click", async () => {
    state.marketplaceMine = button.dataset.marketplaceScope === "mine";
    await loadPage();
  }));
  document.querySelectorAll("[data-marketplace-contact]").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const { conversationId } = await api(`/api/marketplace/projects/${button.dataset.marketplaceContact}/contact`, {
        method: "POST",
        body: "{}"
      });
      notify("Private conversation opened.");
      state.page = "messages";
      renderNav();
      await loadPage();
      await openDirectChat(conversationId);
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  }));
  document.querySelectorAll("[data-marketplace-remove]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Remove this marketplace listing? Existing conversations will remain available.")) return;
    button.disabled = true;
    try {
      await api(`/api/marketplace/projects/${button.dataset.marketplaceRemove}`, { method: "DELETE" });
      notify("Marketplace listing removed.");
      await loadPage();
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  }));
}

async function loadFeedPosts(page = state.feedPage) {
  const params = new URLSearchParams({ page: String(page), q: state.feedQuery, category: state.feedCategory });
  const { posts, limit, total } = await api(`/api/feed/posts?${params}`);
  const lastPage = Math.max(1, Math.ceil(total / limit));
  if (page > lastPage) return loadFeedPosts(lastPage);
  state.feedPosts = posts;
  state.feedPage = page;
  $("#feed-posts").innerHTML = posts.length
    ? posts.map((post) => feedPostCard(post)).join("")
    : `<div class="empty-state"><h2 class="font-display font-extrabold">Start the conversation</h2><p class="mt-1 text-sm text-slate-500">Share an idea, project link, or image with the community.</p></div>`;
  $("#feed-pagination").innerHTML = lastPage > 1
    ? `<button class="quiet-button" data-feed-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>← Newer</button><span>Page ${page} of ${lastPage}</span><button class="quiet-button" data-feed-page="${page + 1}" ${page >= lastPage ? "disabled" : ""}>Older →</button>`
    : "";
  document.querySelectorAll("[data-feed-page]").forEach((button) => button.addEventListener("click", () => {
    loadFeedPosts(Number(button.dataset.feedPage)).catch((error) => notify(error.message, true));
  }));
  bindFeedPostActions();
}

function memberCard(member) {
  const picture = member.avatarUrl
    ? `<img class="feed-avatar" src="${esc(member.avatarUrl)}" alt="">`
    : `<div class="feed-avatar feed-avatar-fallback">${esc(member.name.charAt(0).toUpperCase())}</div>`;
  return `<article class="member-mini-card"><button class="feed-author-button" data-open-member="${member.id}" type="button">${picture}<span class="min-w-0 text-left"><strong class="block truncate text-sm">${esc(member.name)}</strong><small class="block truncate text-xs text-slate-500">${esc(member.headline || member.role)}</small></span></button><button class="follow-button ${member.followedByMe ? "following" : ""}" data-follow-member="${member.id}" data-following="${Boolean(member.followedByMe)}" type="button">${member.followedByMe ? "Following" : "Follow"}</button></article>`;
}

async function loadHomeSpotlight() {
  const [summary, { members }] = await Promise.all([
    api("/api/home/summary"),
    api("/api/members/recommended")
  ]);
  $("#home-stats").innerHTML = [
    [summary.stats.members, "members building"],
    [summary.stats.openProjects, "open projects"],
    [summary.stats.communityPosts, "community posts"]
  ].map(([value, label]) => `<div class="home-stat"><strong>${value}</strong><span>${label}</span></div>`).join("");
  const projects = summary.projects.length
    ? summary.projects.slice(0, 3).map((project) => `<article class="featured-project"><span class="tag">${esc(project.category)}</span><h3 class="mt-2 font-display text-sm font-extrabold">${esc(project.title)}</h3><p class="mt-1 text-xs leading-5 text-slate-500">${esc(project.description.slice(0, 120))}${project.description.length > 120 ? "…" : ""}</p><small class="mt-2 block text-xs text-slate-400">By ${esc(project.clientName)}${project.budget ? ` · ${esc(project.budget)}` : ""}</small></article>`).join("")
    : `<p class="text-sm text-slate-500">New opportunities will show up here.</p>`;
  const trending = summary.trendingSkills.length
    ? summary.trendingSkills.map((skill) => `<button class="trending-skill" data-skill-search="${esc(skill.name)}" type="button">${esc(skill.name)} <span>${skill.members}</span></button>`).join("")
    : `<p class="text-xs text-slate-400">Add skills to your profile to help people find you.</p>`;
  const recommended = members.length ? members.slice(0, 4).map(memberCard).join("") : `<p class="text-sm text-slate-500">Invite a teammate and grow the community.</p>`;
  $("#home-spotlight").innerHTML = `<section class="surface home-widget p-5"><div class="flex items-center justify-between"><div><div class="section-kicker">Fresh opportunities</div><h2 class="font-display mt-2 text-lg font-extrabold">Featured projects</h2></div>${state.user.role !== "learner" ? `<button class="text-xs font-bold text-violet-700" data-home-projects type="button">Explore all</button>` : ""}</div><div class="mt-4 grid gap-3">${projects}</div></section>
    <section class="surface home-widget p-5"><div class="section-kicker">Popular skills</div><h2 class="font-display mt-2 text-lg font-extrabold">Trending in the community</h2><div class="mt-3 flex flex-wrap gap-2">${trending}</div></section>
    <section class="surface home-widget p-5"><div class="flex items-center justify-between"><div><div class="section-kicker">People to know</div><h2 class="font-display mt-2 text-lg font-extrabold">Recommended members</h2></div><button class="text-xs font-bold text-violet-700" data-home-learn type="button">Learning hub</button></div><div class="mt-3 grid gap-3">${recommended}</div></section>
    <section class="home-learning-card"><span class="section-kicker !text-white/70">Keep growing</span><h2 class="font-display mt-2 text-lg font-extrabold text-white">One new skill can open a door.</h2><p class="mt-2 text-sm leading-5 text-white/75">Explore curated programming and cybersecurity learning resources.</p><button class="home-hero-link mt-3" data-home-learn type="button">Open learning hub <span>→</span></button></section>`;
}

function bindFeedPostActions() {
  const searchForm = $("#feed-search-form");
  if (searchForm && !searchForm.dataset.bound) {
    searchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      state.feedQuery = $("#feed-search").value.trim();
      state.feedCategory = $("#feed-category").value;
      loadFeedPosts(1).catch((error) => notify(error.message, true));
    });
    $("#clear-feed-search").addEventListener("click", () => {
      state.feedQuery = "";
      state.feedCategory = "";
      loadFeedPosts(1).catch((error) => notify(error.message, true));
    });
    searchForm.dataset.bound = "true";
  }
  const formElement = $("#feed-form");
  if (formElement && !formElement.dataset.bound) formElement.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = form.elements.body.value.trim();
    const projectUrl = form.elements.projectUrl.value.trim();
    if (!body && !projectUrl && !form.elements.image.files.length) {
      return notify("Add some text, a project link, or an image.", true);
    }
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api("/api/feed/posts", { method: "POST", body: new FormData(form) });
      form.reset();
      state.feedPage = 1;
      notify("Your post is live.");
      await loadFeedPosts(1);
    } catch (error) {
      notify(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  if (formElement) formElement.dataset.bound = "true";
  document.querySelectorAll(".feed-delete-button").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Remove this post for everyone? Its image and link will also be removed.")) return;
    button.disabled = true;
    try {
      await api(`/api/feed/posts/${button.dataset.postId}`, { method: "DELETE" });
      notify("Post removed.");
      await refreshVisiblePosts();
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  }));
  bindPostInteractions();
}

function bindPostInteractions() {
  const container = $("#main-content");
  if (!container || container.dataset.postInteractionsBound) return;
  container.dataset.postInteractionsBound = "true";
  container.addEventListener("click", async (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const member = target.closest("[data-open-member]");
    const follow = target.closest("[data-follow-member]");
    const homeProjects = target.closest("[data-home-projects]");
    const homeLearn = target.closest("[data-home-learn]");
    const skillSearch = target.closest("[data-skill-search]");
    if (member) return openMemberProfile(Number(member.dataset.openMember));
    if (homeProjects || homeLearn || skillSearch) {
      state.page = homeProjects ? "projects" : homeLearn ? "learn" : "feed";
      if (skillSearch) state.feedQuery = skillSearch.dataset.skillSearch;
      renderNav();
      await loadPage();
      if (skillSearch) {
        $("#feed-search").value = state.feedQuery;
        await loadFeedPosts(1);
      }
      return;
    }
    const reaction = target.closest("[data-post-reaction]");
    const save = target.closest("[data-post-save]");
    const comments = target.closest("[data-post-comments]");
    const reply = target.closest("[data-reply-to]");
    const removeComment = target.closest("[data-delete-comment]");
    try {
      if (follow) {
        const memberId = Number(follow.dataset.followMember);
        const currentlyFollowing = follow.dataset.following === "true";
        follow.disabled = true;
        await api(`/api/members/${memberId}/follow`, { method: currentlyFollowing ? "DELETE" : "POST" });
        if (state.page === "member") await openMemberProfile(memberId);
        else {
          await loadHomeSpotlight();
          follow.disabled = false;
        }
      } else if (reaction) {
        reaction.disabled = true;
        const postId = reaction.dataset.postReaction;
        const endpoint = `/api/feed/posts/${postId}/reaction`;
        await api(endpoint, reaction.getAttribute("aria-pressed") === "true"
          ? { method: "DELETE" }
          : { method: "POST", body: JSON.stringify({ reaction: "like" }) });
        await refreshVisiblePosts();
      } else if (save) {
        save.disabled = true;
        const postId = save.dataset.postSave;
        const isSaved = save.textContent.trim() === "Saved";
        await api(`/api/feed/posts/${postId}/save`, { method: isSaved ? "DELETE" : "POST", ...(isSaved ? {} : { body: "{}" }) });
        if (state.page === "saved") await loadSavedPosts();
        else await refreshVisiblePosts();
      } else if (comments) {
        const postId = comments.dataset.postComments;
        const panel = $(`#comments-${postId}`);
        const opening = panel.classList.contains("hidden");
        panel.classList.toggle("hidden", !opening);
        if (opening && !panel.dataset.loaded) await loadPostComments(postId);
      } else if (reply) {
        const postId = reply.dataset.replyTo;
        const form = $(`[data-comment-form="${postId}"]`);
        form.elements.parentId.value = reply.dataset.commentId;
        form.querySelector(".comment-reply-context").textContent = `Replying to ${reply.dataset.commentAuthor}`;
        form.elements.body.focus();
      } else if (removeComment) {
        const postId = removeComment.dataset.postId;
        await api(`/api/feed/posts/${postId}/comments/${removeComment.dataset.deleteComment}`, { method: "DELETE" });
        await loadPostComments(postId);
      }
    } catch (error) {
      notify(error.message, true);
    }
  });
  container.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-comment-form]");
    if (!form) return;
    event.preventDefault();
    const postId = form.dataset.commentForm;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api(`/api/feed/posts/${postId}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: form.elements.body.value, parentId: form.elements.parentId.value || null })
      });
      form.reset();
      form.querySelector(".comment-reply-context").textContent = "";
      await refreshVisiblePosts(postId);
    } catch (error) {
      notify(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}

async function loadPostComments(postId) {
  const { comments } = await api(`/api/feed/posts/${postId}/comments`);
  const list = $(`#comments-list-${postId}`);
  list.innerHTML = comments.length ? comments.map((comment) => {
    const mine = Number(comment.userId) === Number(state.user.id);
    return `<article class="post-comment ${comment.parentId ? "post-comment-reply" : ""}"><div class="flex items-start justify-between gap-2"><button class="comment-author" data-open-member="${comment.userId}" type="button">${esc(comment.name)}</button><div class="flex gap-2">${!comment.deletedAt ? `<button class="text-xs font-bold text-violet-700" data-reply-to="${postId}" data-comment-id="${comment.id}" data-comment-author="${esc(comment.name)}" type="button">Reply</button>` : ""}${!comment.deletedAt && (mine || state.user.isAdmin) ? `<button class="text-xs font-bold text-rose-600" data-post-id="${postId}" data-delete-comment="${comment.id}" type="button">Delete</button>` : ""}</div></div><p class="mt-1 whitespace-pre-wrap text-sm text-slate-600">${comment.deletedAt ? `<span class="italic text-slate-400">Comment removed.</span>` : esc(comment.body)}</p></article>`;
  }).join("") : `<p class="text-sm text-slate-400">No comments yet. Start a helpful conversation.</p>`;
  $(`#comments-${postId}`).dataset.loaded = "true";
}

async function refreshVisiblePosts(openCommentPostId = null) {
  if (state.page === "saved") await loadSavedPosts();
  else if (state.page === "admin") await loadAdminPage($("#admin-search")?.value || "");
  else if (state.page === "member") await openMemberProfile(state.memberProfileId);
  else await loadFeedPosts();
  if (openCommentPostId) {
    const panel = $(`#comments-${openCommentPostId}`);
    if (panel) {
      panel.classList.remove("hidden");
      await loadPostComments(openCommentPostId);
    }
  }
}


const courses = [
  { area: "Programming", level: "Beginner", title: "Web development foundations", description: "Understand how the web works, then build your first responsive page.", icon: "⌘", color: "bg-violet-50 text-violet-700", links: [{ name: "MDN Learn Web Development", url: "https://developer.mozilla.org/en-US/docs/Learn_web_development" }, { name: "freeCodeCamp Responsive Web Design", url: "https://www.freecodecamp.org/learn/2022/responsive-web-design/" }] },
  { area: "Programming", level: "Beginner", title: "Learn JavaScript", description: "Practice the fundamentals that bring websites to life.", icon: "{ }", color: "bg-amber-50 text-amber-700", links: [{ name: "The Modern JavaScript Tutorial", url: "https://javascript.info/" }, { name: "freeCodeCamp JavaScript Algorithms", url: "https://www.freecodecamp.org/learn/javascript-algorithms-and-data-structures-v8/" }] },
  { area: "Cybersecurity", level: "Beginner", title: "Cybersecurity fundamentals", description: "Explore core concepts and safe security practices with guided lessons.", icon: "⛨", color: "bg-emerald-50 text-emerald-700", links: [{ name: "Cisco Networking Academy", url: "https://www.netacad.com/courses/cybersecurity" }, { name: "OpenLearn: Digital security", url: "https://www.open.edu/openlearn/science-maths-technology/digital-computing/digital-security" }] },
  { area: "Cybersecurity", level: "Practice safely", title: "Web security basics", description: "Learn common web security concepts in authorized, intentionally safe labs.", icon: "⌑", color: "bg-sky-50 text-sky-700", links: [{ name: "OWASP WebGoat (training)", url: "https://owasp.org/www-project-webgoat/" }, { name: "PortSwigger Web Security Academy", url: "https://portswigger.net/web-security" }] }
];

function learningPage() {
  return `<div><div class="section-kicker">Curiosity looks good on you</div><h1 class="page-heading mt-2">The learning hub</h1><p class="mt-2 max-w-2xl text-sm leading-6 text-slate-500">A hand-picked starting point for your next skill. These free resources are hosted by trusted learning platforms.</p></div><div class="mt-7 grid gap-4 md:grid-cols-2">${courses.map((course) => `<article class="surface p-5 sm:p-6"><div class="flex items-start justify-between"><span class="grid h-11 w-11 place-items-center rounded-xl ${course.color} text-xl font-bold">${course.icon}</span><span class="tag">${course.level}</span></div><div class="section-kicker mt-5">${course.area}</div><h2 class="font-display mt-2 text-lg font-extrabold">${course.title}</h2><p class="mt-2 text-sm leading-6 text-slate-500">${course.description}</p><div class="mt-5 space-y-2">${course.links.map((link) => `<a class="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2.5 text-sm font-semibold text-slate-700 hover:border-violet-200 hover:text-violet-700" href="${link.url}" target="_blank" rel="noopener noreferrer">${link.name}<span>↗</span></a>`).join("")}</div></article>`).join("")}</div><p class="mt-5 text-xs text-slate-400">Practice only in environments you own or have explicit permission to use.</p>`;
}

function profilePage() {
  const picture = state.user.avatarUrl
    ? `<img class="profile-picture" src="${esc(state.user.avatarUrl)}" alt="${esc(state.user.name)} profile picture">`
    : `<div class="profile-picture-fallback">${esc(state.user.name.charAt(0).toUpperCase())}</div>`;
  return `<div><div class="section-kicker">Your corner of Maxtech Innovate</div><h1 class="page-heading mt-2">My profile</h1><p class="mt-2 text-sm text-slate-500">Share what you do and help the community find your work.</p></div><section class="surface mt-7 max-w-2xl p-6"><div class="flex items-center gap-4">${picture}<div><h2 class="font-display text-xl font-extrabold">${esc(state.user.name)}</h2><p class="text-sm capitalize text-slate-500">${esc(state.user.role)} · ${state.user.emailVerified ? "Email verified" : "Email not verified"}</p></div></div><form id="avatar-form" class="mt-5 flex flex-wrap items-end gap-3"><label class="field-label min-w-0 flex-1">Profile picture (JPEG, PNG, or WebP; up to 2 MB)<input name="avatar" type="file" accept="image/jpeg,image/png,image/webp" required></label><button class="primary-button" type="submit">Upload picture</button>${state.user.avatarUrl ? `<button id="remove-avatar" class="quiet-button" type="button">Remove</button>` : ""}</form><form id="profile-form" class="mt-6 grid gap-3 border-t border-slate-100 pt-5"><label class="field-label">Professional headline<input name="headline" maxlength="120" value="${esc(state.user.headline || "")}" placeholder="e.g. Full-stack developer helping small teams"></label><label class="field-label">About you<textarea name="bio" rows="3" maxlength="500" placeholder="A short introduction…">${esc(state.user.bio || "")}</textarea></label><label class="field-label">Skills, separated by commas<input name="skills" maxlength="200" value="${esc(state.user.skills || "")}" placeholder="JavaScript, UX, Python"></label><label class="field-label">Portfolio URL<input name="portfolioUrl" type="url" maxlength="2048" value="${esc(state.user.portfolioUrl || "")}" placeholder="https://your-portfolio.example"></label><button class="primary-button justify-self-start" type="submit">Save profile</button></form><div class="mt-6 border-t border-slate-100 pt-5"><div class="section-kicker">Account email</div><p class="mt-1 text-sm">${esc(state.user.email)}</p></div></section>`;
}

function savedPage() {
  return `<div><div class="section-kicker">Your reading list</div><h1 class="page-heading mt-2">Saved posts</h1><p class="mt-2 text-sm text-slate-500">Keep useful ideas and project inspiration close.</p></div><div id="saved-posts" data-post-list class="mt-6 grid max-w-3xl gap-4"></div>`;
}

async function loadSavedPosts() {
  const { posts } = await api("/api/me/saved-posts");
  state.feedPosts = posts;
  $("#saved-posts").innerHTML = posts.length
    ? posts.map((post) => feedPostCard(post)).join("")
    : `<div class="empty-state"><h2 class="font-display font-extrabold">Nothing saved yet</h2><p class="mt-1 text-sm text-slate-500">Save a post from Home to find it here later.</p></div>`;
  bindFeedPostActions();
}

function notificationsPage() {
  return `<div class="flex flex-wrap items-end justify-between gap-3"><div><div class="section-kicker">Stay in the loop</div><h1 class="page-heading mt-2">Notifications</h1><p class="mt-2 text-sm text-slate-500">Reactions, replies, follows, and project updates.</p></div><button id="read-all-notifications" class="quiet-button" type="button">Mark all as read</button></div><div id="notification-list" class="mt-6 grid max-w-3xl gap-3"></div>`;
}

async function loadNotifications() {
  const { notifications, unreadCount } = await api("/api/notifications");
  state.unreadNotifications = unreadCount;
  renderNav();
  $("#notification-list").innerHTML = notifications.length
    ? notifications.map((item) => `<article class="notification-card ${item.readAt ? "" : "unread"}"><div class="min-w-0 flex-1"><button class="notification-actor" data-open-member="${item.actorId || ""}" ${item.actorId ? "" : "disabled"} type="button">${esc(item.actorName || "Maxtech Innovate")}</button><span class="text-sm text-slate-600"> ${esc(item.body)}</span><p class="mt-1 text-xs text-slate-400">${new Date(`${item.createdAt}Z`).toLocaleString()}</p></div><div class="flex gap-2">${item.type === "marketplace_inquiry" && item.entityType === "conversation" ? `<button class="primary-button !px-3 !py-2 !text-xs" data-open-notification-conversation="${item.entityId}" type="button">Open chat</button>` : ""}${!item.readAt ? `<button class="quiet-button" data-read-notification="${item.id}" type="button">Mark read</button>` : ""}</div></article>`).join("")
    : `<div class="empty-state"><h2 class="font-display font-extrabold">You’re all caught up</h2><p class="mt-1 text-sm text-slate-500">New activity will appear here.</p></div>`;
  $("#read-all-notifications").onclick = async () => {
    try {
      await api("/api/notifications/read-all", { method: "POST", body: "{}" });
      await loadNotifications();
    } catch (error) {
      notify(error.message, true);
    }
  };
  document.querySelectorAll("[data-read-notification]").forEach((button) => button.addEventListener("click", async () => {
    try {
      await api(`/api/notifications/${button.dataset.readNotification}/read`, { method: "POST", body: "{}" });
      await loadNotifications();
    } catch (error) {
      notify(error.message, true);
    }
  }));
  document.querySelectorAll("[data-open-notification-conversation]").forEach((button) => button.addEventListener("click", async () => {
    try {
      state.page = "messages";
      renderNav();
      await loadPage();
      await openDirectChat(Number(button.dataset.openNotificationConversation));
    } catch (error) {
      notify(error.message, true);
    }
  }));
}

async function openMemberProfile(memberId) {
  state.memberReturnPage = state.page === "member" ? state.memberReturnPage : state.page;
  state.memberProfileId = memberId;
  state.page = "member";
  renderNav();
  $("#main-content").innerHTML = `<div class="surface p-8 text-center text-sm text-slate-500">Loading member profile…</div>`;
  try {
    const { member, reviews, posts } = await api(`/api/members/${memberId}`);
    const picture = member.avatarUrl
      ? `<img class="profile-picture" src="${esc(member.avatarUrl)}" alt="">`
      : `<div class="profile-picture-fallback">${esc(member.name.charAt(0).toUpperCase())}</div>`;
    const rating = member.stats.reviewCount
      ? `<span class="profile-rating">★ ${member.stats.averageRating} <small>(${member.stats.reviewCount} reviews)</small></span>`
      : `<span class="text-xs text-slate-400">New to Maxtech</span>`;
    $("#main-content").innerHTML = `<button id="back-member-profile" class="mb-5 text-sm font-bold text-violet-700" type="button">← Back</button><section class="surface member-profile-header p-6 sm:p-8"><div class="flex flex-wrap items-start justify-between gap-5"><div class="flex items-center gap-4">${picture}<div><div class="section-kicker capitalize">${esc(member.role)}</div><h1 class="page-heading mt-1">${esc(member.name)}</h1><p class="mt-1 text-sm text-slate-500">${esc(member.headline || "Maxtech community member")}</p>${rating}</div></div>${Number(member.id) !== Number(state.user.id) ? `<button class="follow-button ${member.followedByMe ? "following" : ""}" data-follow-member="${member.id}" data-following="${member.followedByMe}" type="button">${member.followedByMe ? "Following" : "Follow member"}</button>` : ""}</div><div class="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">${[[member.stats.followers, "Followers"], [member.stats.following, "Following"], [member.stats.completedProjects, "Projects completed"], [member.stats.averageRating, "Average rating"]].map(([value, label]) => `<div class="profile-stat"><strong>${value}</strong><span>${label}</span></div>`).join("")}</div>${member.bio ? `<p class="mt-5 whitespace-pre-wrap text-sm leading-6 text-slate-600">${esc(member.bio)}</p>` : ""}<div class="mt-4 flex flex-wrap gap-2">${member.skills.map((skill) => `<span class="tag">${esc(skill)}</span>`).join("")}</div>${member.portfolioUrl ? `<a class="feed-project-link mt-4 inline-flex" href="${esc(member.portfolioUrl)}" target="_blank" rel="noopener noreferrer">Portfolio <span>↗</span></a>` : ""}</section>
      <div class="member-profile-grid mt-6"><section><div class="section-kicker">Public activity</div><h2 class="font-display mt-2 text-xl font-extrabold">Recent posts</h2><div id="member-posts" class="mt-4 grid gap-4">${posts.length ? posts.map((post) => feedPostCard(post)).join("") : `<div class="empty-state text-sm text-slate-500">No posts shared yet.</div>`}</div></section><aside><div class="section-kicker">Client feedback</div><h2 class="font-display mt-2 text-xl font-extrabold">Project reviews</h2><div class="mt-4 grid gap-3">${reviews.length ? reviews.map((review) => `<article class="surface p-4"><div class="flex justify-between gap-3"><strong>${esc(review.projectTitle)}</strong><span class="profile-rating">★ ${review.rating}</span></div><p class="mt-2 text-sm leading-6 text-slate-600">${esc(review.body || "Great collaboration.")}</p><small class="mt-2 block text-xs text-slate-400">By ${esc(review.reviewerName)}</small></article>`).join("") : `<div class="empty-state text-sm text-slate-500">Reviews appear after a project is completed.</div>`}</div></aside></div>`;
    $("#back-member-profile").addEventListener("click", () => {
      state.page = state.memberReturnPage;
      renderNav();
      loadPage();
    });
    bindFeedPostActions();
  } catch (error) {
    $("#main-content").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`;
  }
}

function adminPage() {
  return `<div><div class="section-kicker">Platform management</div><h1 class="page-heading mt-2">Admin dashboard</h1><p class="mt-2 text-sm text-slate-500">Manage member accounts, review community posts, and contact users directly.</p></div>
    <div id="admin-metrics" class="dashboard-stats mt-7"></div>
    <section class="surface mt-7 overflow-hidden"><div class="border-b border-slate-100 p-5 sm:p-6"><h2 class="font-display text-lg font-extrabold">All members</h2><p class="mt-1 text-sm text-slate-500">Edit profiles, change roles, block access, or open a private conversation.</p><form id="admin-search-form" class="project-toolbar mt-4"><label class="project-search"><span aria-hidden="true">⌕</span><input id="admin-search" type="search" maxlength="100" placeholder="Search by name or email" aria-label="Search users"></label><button class="primary-button" type="submit">Search</button></form></div><div id="admin-users" class="divide-y divide-slate-100 p-5 sm:p-6">Loading users…</div><div id="admin-user-pagination" class="pagination-controls border-t border-slate-100 px-5 py-3 sm:px-6"></div></section>
    <section class="surface mt-7 overflow-hidden"><div class="border-b border-slate-100 p-5 sm:p-6"><h2 class="font-display text-lg font-extrabold">Community posts</h2><p class="mt-1 text-sm text-slate-500">Review posts across all accounts, including posts by blocked members.</p></div><div id="admin-posts" class="grid gap-4 p-5 sm:p-6">Loading posts…</div><div id="admin-post-pagination" class="pagination-controls border-t border-slate-100 px-5 py-3 sm:px-6"></div></section>`;
}

function renderAdminUsers(users, page, limit, total, query) {
  $("#admin-users").innerHTML = users.length ? users.map((user) => {
    const picture = user.avatarUrl
      ? `<img class="admin-user-picture" src="${esc(user.avatarUrl)}" alt="">`
      : `<div class="admin-user-picture admin-user-fallback">${esc(user.name.charAt(0).toUpperCase())}</div>`;
    const self = Number(user.id) === Number(state.user.id);
    const roleOptions = ["client", "programmer", "learner"].map((role) =>
      `<option value="${role}" ${role === user.role ? "selected" : ""}>${role}</option>`
    ).join("");
    return `<article class="admin-user-card"><div class="admin-user-row"><div class="flex min-w-0 items-center gap-3">${picture}<div class="min-w-0"><h3 class="truncate text-sm font-bold">${esc(user.name)}${user.isAdmin ? ` <span class="tag">Admin</span>` : ""}</h3><p class="truncate text-xs text-slate-500">${esc(user.email)}</p><p class="mt-1 text-xs capitalize text-slate-400">${esc(user.role)} · ${user.emailVerified ? "Verified" : "Unverified"} · ${user.active ? "Active" : "Blocked"}</p></div></div><div class="admin-user-actions">${!self && user.active && user.emailVerified ? `<button class="quiet-button admin-message-button" data-user-id="${user.id}" type="button">Message / call</button>` : ""}<button class="${user.active ? "quiet-button" : "primary-button"} admin-status-button" data-user-id="${user.id}" data-active="${!user.active}" ${self ? "disabled title=\"You cannot block your own account\"" : ""} type="button">${user.active ? "Block" : "Unblock"}</button>${!self && !user.isAdmin ? `<button class="quiet-button admin-delete-button" data-user-id="${user.id}" type="button">Delete</button>` : ""}</div></div>
      <details class="admin-edit-details"><summary>Edit profile and role</summary><form class="admin-edit-form mt-3 grid gap-3 sm:grid-cols-2" data-user-id="${user.id}"><label class="field-label">Name<input name="name" maxlength="80" value="${esc(user.name)}" required></label><label class="field-label">Role<select name="role">${roleOptions}</select></label><label class="field-label sm:col-span-2">About<textarea name="bio" rows="2" maxlength="500">${esc(user.bio)}</textarea></label><label class="field-label sm:col-span-2">Skills<input name="skills" maxlength="200" value="${esc(user.skills)}"></label><button class="primary-button sm:col-span-2" type="submit">Save member details</button></form></details>
    </article>`;
  }).join("") : `<div class="empty-state text-sm text-slate-500">No matching accounts.</div>`;
  const pages = Math.max(1, Math.ceil(total / limit));
  $("#admin-user-pagination").innerHTML = pages > 1
    ? `<button class="quiet-button" data-admin-user-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>← Previous</button><span>Page ${page} of ${pages} · ${total} members</span><button class="quiet-button" data-admin-user-page="${page + 1}" ${page >= pages ? "disabled" : ""}>Next →</button>`
    : `<span>${total} ${total === 1 ? "member" : "members"}</span>`;
  document.querySelectorAll(".admin-status-button").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await api(`/api/admin/users/${button.dataset.userId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ active: button.dataset.active === "true" })
      });
      notify("Account status updated.");
      await loadAdminPage(query, adminUsersPage);
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  }));
  document.querySelectorAll(".admin-delete-button").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm("Delete this account? Personal details will be removed, the email can be used to register again, and existing posts/messages will remain under Deleted user.")) return;
    button.disabled = true;
    try {
      const result = await api(`/api/admin/users/${button.dataset.userId}`, { method: "DELETE" });
      notify(result.message);
      await loadAdminPage(query, adminUsersPage);
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  }));

  document.querySelectorAll(".admin-edit-form").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    try {
      await api(`/api/admin/users/${form.dataset.userId}`, {
        method: "PATCH",
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      notify("Member profile updated.");
      await loadAdminPage(query, adminUsersPage);
    } catch (error) {
      notify(error.message, true);
      submit.disabled = false;
    }
  }));
  document.querySelectorAll(".admin-message-button").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const { conversationId } = await api(`/api/admin/users/${button.dataset.userId}/conversation`, {
        method: "POST",
        body: "{}"
      });
      state.page = "messages";
      renderNav();
      await openDirectChat(conversationId);
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  }));
  document.querySelectorAll("[data-admin-user-page]").forEach((button) => button.addEventListener("click", () => {
    loadAdminPage(query, Number(button.dataset.adminUserPage)).catch((error) => notify(error.message, true));
  }));
}

function renderAdminPosts(posts, page, limit, total) {
  $("#admin-posts").innerHTML = posts.length
    ? posts.map((post) => feedPostCard(post, true)).join("")
    : `<div class="empty-state text-sm text-slate-500">No community posts yet.</div>`;
  const pages = Math.max(1, Math.ceil(total / limit));
  $("#admin-post-pagination").innerHTML = pages > 1
    ? `<button class="quiet-button" data-admin-post-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>← Previous</button><span>Page ${page} of ${pages} · ${total} posts</span><button class="quiet-button" data-admin-post-page="${page + 1}" ${page >= pages ? "disabled" : ""}>Next →</button>`
    : `<span>${total} ${total === 1 ? "post" : "posts"}</span>`;
  document.querySelectorAll("[data-admin-post-page]").forEach((button) => button.addEventListener("click", () => {
    loadAdminPage($("#admin-search").value, adminUsersPage, Number(button.dataset.adminPostPage))
      .catch((error) => notify(error.message, true));
  }));
  bindFeedPostActions();
}

async function loadAdminPage(query = "", userPage = adminUsersPage, postPage = adminPostsPage) {
  adminUsersPage = userPage;
  adminPostsPage = postPage;
  const [{ users, projects, messages, feedPosts }, userResult, postResult] = await Promise.all([
    api("/api/admin/overview"),
    api(`/api/admin/users?q=${encodeURIComponent(query)}&page=${userPage}`),
    api(`/api/admin/posts?page=${postPage}`)
  ]);
  $("#admin-metrics").innerHTML = [
    ["♙", users.total || 0, "Total accounts", "violet"],
    ["✓", users.verified || 0, "Verified accounts", "green"],
    ["▤", projects.total || 0, "Total projects", "blue"],
    ["↗", projects.open || 0, "Open projects", "violet"],
    ["◇", messages || 0, "Chat messages", "green"],
    ["▧", feedPosts || 0, "Community posts", "blue"]
  ].map(([icon, value, label, color]) => `<article class="stat-card"><span class="stat-icon ${color}">${icon}</span><div><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div></article>`).join("");
  renderAdminUsers(userResult.users, userResult.page, userResult.limit, userResult.total, query);
  renderAdminPosts(postResult.posts, postResult.page, postResult.limit, postResult.total);
}

async function loadPage() {
  const content = $("#main-content");
  content.innerHTML = `<div class="surface p-8 text-center text-sm text-slate-500">Getting your workspace ready…</div>`;
  try {
    if (state.page === "feed") {
      content.innerHTML = feedPage();
      await Promise.all([
        loadFeedPosts(),
        loadHomeSpotlight().catch((error) => {
          $("#home-stats").innerHTML = "";
          $("#home-spotlight").innerHTML = `<section class="surface home-widget p-5"><p class="text-sm text-rose-600">${esc(error.message)}</p></section>`;
        })
      ]);
    } else if (state.page === "saved") {
      content.innerHTML = savedPage();
      await loadSavedPosts();
    } else if (state.page === "notifications") {
      content.innerHTML = notificationsPage();
      await loadNotifications();
    } else if (state.page === "projects") {
      const { projects } = await api("/api/projects");
      state.projects = projects;
      content.innerHTML = projectsPage();
      bindProjectActions();
    } else if (state.page === "marketplace") {
      await loadMarketplaceProjects();
      content.innerHTML = marketplacePage();
      bindMarketplaceActions();
    } else if (state.page === "learn") {
      content.innerHTML = learningPage();
    } else if (state.page === "messages") {
      content.innerHTML = messagesPage();
      await loadDirectConversations();
    } else if (state.page === "general-chat") {
      content.innerHTML = generalChatPage();
      await loadGeneralChat();
    } else if (state.page === "admin" && state.user.isAdmin) {
      content.innerHTML = adminPage();
      $("#admin-search-form").addEventListener("submit", (event) => {
        event.preventDefault();
        adminUsersPage = 1;
        loadAdminPage($("#admin-search").value, 1, adminPostsPage).catch((error) => notify(error.message, true));
      });
      await loadAdminPage();
    } else {
      content.innerHTML = profilePage();
      $("#avatar-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const button = event.currentTarget.querySelector("button[type=submit]");
        button.disabled = true;
        try {
          const result = await api("/api/me/avatar", { method: "PUT", body: new FormData(event.currentTarget) });
          state.user = result.user;
          notify("Profile picture updated.");
          await loadPage();
        } catch (error) {
          notify(error.message, true);
          button.disabled = false;
        }
      });
      $("#remove-avatar")?.addEventListener("click", async () => {
        try {
          const result = await api("/api/me/avatar", { method: "DELETE" });
          state.user = result.user;
          notify("Profile picture removed.");
          await loadPage();
        } catch (error) {
          notify(error.message, true);
        }
      });
      $("#profile-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector("button[type=submit]");
        button.disabled = true;
        try {
          const result = await api("/api/me/profile", {
            method: "PATCH",
            body: JSON.stringify(Object.fromEntries(new FormData(form)))
          });
          state.user = result.user;
          notify("Your profile has been updated.");
          await loadPage();
        } catch (error) {
          notify(error.message, true);
          button.disabled = false;
        }
      });
    }
  } catch (error) {
    content.innerHTML = `<div class="empty-state"><p>${esc(error.message)}</p></div>`;
  }
}

function bindProjectActions() {
  $("#project-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const button = event.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api("/api/projects", { method: "POST", body: JSON.stringify(Object.fromEntries(form)) });
      notify("Your project is live.");
      await loadPage();
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  });
  $("#project-search")?.addEventListener("input", (event) => {
    state.projectQuery = event.target.value;
    renderFilteredProjects();
  });
  $("#project-status")?.addEventListener("change", (event) => {
    state.projectStatusFilter = event.target.value;
    renderFilteredProjects();
  });
  $("#project-category")?.addEventListener("change", (event) => {
    state.projectCategoryFilter = event.target.value;
    renderFilteredProjects();
  });
  bindProjectCardActions();
}

function renderFilteredProjects() {
  $("#project-results").innerHTML = projectResults();
  bindProjectCardActions();
}

function bindProjectCardActions() {
  document.querySelectorAll("[data-interest]").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await api(`/api/projects/${button.dataset.interest}/interest`, { method: "POST", body: "{}" });
      notify("Interest sent — the client can now review your profile.");
      await loadPage();
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  }));
  document.querySelectorAll("[data-interests]").forEach((button) => button.addEventListener("click", () => showInterests(button.dataset.interests)));
  document.querySelectorAll("[data-chat]").forEach((button) => button.addEventListener("click", () => openChat(button.dataset.chat)));
  document.querySelectorAll("[data-workspace]").forEach((button) => button.addEventListener("click", () => {
    openProjectWorkspace(Number(button.dataset.workspace)).catch((error) => notify(error.message, true));
  }));
}

async function openProjectWorkspace(projectId) {
  const project = state.projects.find((item) => Number(item.id) === projectId);
  if (!project) throw new Error("Project not found.");
  const { milestones, completed } = await api(`/api/projects/${projectId}/milestones`);
  const clientView = state.user.role === "client";
  const doneCount = milestones.filter((item) => item.status === "done").length;
  const progress = milestones.length ? Math.round((doneCount / milestones.length) * 100) : 0;
  const milestoneRows = milestones.length
    ? milestones.map((item) => `<article class="milestone-card"><div class="min-w-0 flex-1"><div class="flex flex-wrap items-center gap-2"><strong>${esc(item.title)}</strong><span class="milestone-status ${esc(item.status)}">${item.status.replace("_", " ")}</span></div>${item.description ? `<p class="mt-1 text-sm leading-5 text-slate-500">${esc(item.description)}</p>` : ""}<small class="mt-2 block text-xs text-slate-400">${item.dueDate ? `Due ${esc(item.dueDate)}` : "No due date"} · Added by ${esc(item.creatorName)}</small></div>${!completed ? `<label class="sr-only" for="milestone-${item.id}">Update ${esc(item.title)} status</label><select id="milestone-${item.id}" class="milestone-select" data-milestone-id="${item.id}">${[["pending", "To do"], ["in_progress", "In progress"], ["done", "Done"]].map(([value, label]) => `<option value="${value}" ${item.status === value ? "selected" : ""}>${label}</option>`).join("")}</select>` : ""}</article>`).join("")
    : `<div class="empty-state text-sm text-slate-500">Add the first milestone to plan the work together.</div>`;
  const reviewForm = clientView && completed && !project.has_review
    ? `<form id="project-review-form" class="surface mt-5 p-5"><h2 class="font-display font-extrabold">Review the collaboration</h2><div class="mt-3 grid gap-3 sm:grid-cols-2"><label class="field-label">Rating<select name="rating" required>${[5, 4, 3, 2, 1].map((rating) => `<option value="${rating}">${rating} ${rating === 1 ? "star" : "stars"}</option>`).join("")}</select></label><label class="field-label sm:col-span-2">Feedback<textarea name="body" rows="3" maxlength="1000" placeholder="Share helpful feedback (optional)"></textarea></label></div><button class="primary-button mt-3" type="submit">Submit review</button></form>`
    : clientView && completed && project.has_review
      ? `<div class="surface mt-5 p-4 text-sm text-emerald-700">Thanks for reviewing this project.</div>`
      : "";
  $("#main-content").innerHTML = `<button id="back-projects" class="mb-5 text-sm font-bold text-violet-700" type="button">← Back to projects</button><div class="flex flex-wrap items-start justify-between gap-4"><div><div class="section-kicker">Project workspace · ${esc(project.category || "Other")}</div><h1 class="page-heading mt-2">${esc(project.title)}</h1><p class="mt-2 text-sm text-slate-500">${esc(project.description)}</p></div><button id="workspace-chat" class="primary-button" type="button">Open project chat</button></div><section class="surface mt-5 p-5"><div class="flex flex-wrap items-center justify-between gap-3"><div><h2 class="font-display text-lg font-extrabold">Milestones</h2><p class="mt-1 text-xs text-slate-500">${doneCount} of ${milestones.length} completed</p></div><span class="milestone-progress">${progress}%</span></div><div class="milestone-progress-track mt-3"><span style="width:${progress}%"></span></div><div class="mt-4 grid gap-3">${milestoneRows}</div>${!completed ? `<form id="milestone-form" class="milestone-form mt-5 border-t border-slate-100 pt-4"><h3 class="font-display text-sm font-extrabold">Add a milestone</h3><div class="mt-3 grid gap-3 sm:grid-cols-2"><label class="field-label sm:col-span-2">Milestone<input name="title" maxlength="100" required placeholder="e.g. Approve the first design"></label><label class="field-label">Description<textarea name="description" rows="2" maxlength="500"></textarea></label><label class="field-label">Due date<input name="dueDate" type="date"></label></div><button class="primary-button mt-3 !px-4 !py-2 !text-xs" type="submit">Add milestone</button></form>` : ""}</section>${clientView && !completed ? `<button id="complete-project" class="quiet-button mt-4" type="button">Mark project complete</button>` : completed ? `<p class="mt-4 text-sm font-bold text-emerald-700">This project is complete.</p>` : ""}${reviewForm}`;
  $("#back-projects").addEventListener("click", () => loadPage());
  $("#workspace-chat").addEventListener("click", () => openChat(projectId));
  $("#milestone-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api(`/api/projects/${projectId}/milestones`, { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      notify("Milestone added.");
      await openProjectWorkspace(projectId);
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  });
  document.querySelectorAll("[data-milestone-id]").forEach((select) => select.addEventListener("change", async () => {
    select.disabled = true;
    try {
      await api(`/api/projects/${projectId}/milestones/${select.dataset.milestoneId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: select.value })
      });
      notify("Milestone updated.");
      await openProjectWorkspace(projectId);
    } catch (error) {
      notify(error.message, true);
      select.disabled = false;
    }
  }));
  $("#complete-project")?.addEventListener("click", async () => {
    if (!confirm("Mark this project as complete? You can then leave a review.")) return;
    try {
      await api(`/api/projects/${projectId}/complete`, { method: "POST", body: "{}" });
      await loadPage();
      const refreshedProject = state.projects.find((item) => Number(item.id) === projectId);
      if (refreshedProject) await openProjectWorkspace(projectId);
      notify("Project marked complete.");
    } catch (error) {
      notify(error.message, true);
    }
  });
  $("#project-review-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await api(`/api/projects/${projectId}/reviews`, {
        method: "POST",
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      notify("Your review has been submitted.");
      await loadPage();
      await openProjectWorkspace(projectId);
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  });
}

async function showInterests(projectId) {
  try {
    const { interests } = await api(`/api/projects/${projectId}/interests`);
    const project = state.projects.find((item) => String(item.id) === String(projectId));
    const body = interests.length ? interests.map((person) => `<article class="rounded-xl border border-slate-100 p-4"><div class="flex flex-wrap items-start justify-between gap-3"><div><h3 class="font-display font-extrabold">${esc(person.name)}</h3><p class="mt-1 text-xs text-slate-400">${esc(person.email)}</p></div><button class="primary-button !px-3 !py-2 !text-xs" data-award="${person.id}" data-project="${projectId}">Award project <span>→</span></button></div>${person.bio ? `<p class="mt-3 text-sm leading-6 text-slate-500">${esc(person.bio)}</p>` : ""}${person.skills ? `<div class="mt-3 flex flex-wrap gap-2">${person.skills.split(",").map((skill) => `<span class="tag">${esc(skill.trim())}</span>`).join("")}</div>` : ""}</article>`).join("") : `<div class="empty-state"><p class="text-sm text-slate-500">No programmers have expressed interest yet.</p></div>`;
    $("#main-content").innerHTML = `<button id="back-projects" class="mb-5 text-sm font-bold text-violet-700">← Back to projects</button><div class="section-kicker">People interested in</div><h1 class="page-heading mt-2">${esc(project ? project.title : "Your project")}</h1><div class="mt-6 grid max-w-3xl gap-3">${body}</div>`;
    $("#back-projects").addEventListener("click", loadPage);
    document.querySelectorAll("[data-award]").forEach((button) => button.addEventListener("click", async () => {
      if (!confirm("Award this project to this programmer? The project chat will open for both of you.")) return;
      button.disabled = true;
      try {
        await api(`/api/projects/${button.dataset.project}/award`, { method: "POST", body: JSON.stringify({ programmerId: Number(button.dataset.award) }) });
        notify("Project awarded. Your private chat is ready.");
        await loadPage();
      } catch (error) {
        notify(error.message, true);
        button.disabled = false;
      }
    }));
  } catch (error) {
    notify(error.message, true);
  }
}

async function openChat(projectId) {
  return openConversation("project", Number(projectId));
}

async function openDirectChat(conversationId) {
  return openConversation("direct", Number(conversationId));
}

async function openConversation(type, id) {
  closeProjectChat();
  state.activeChatId = id;
  state.activeChatType = type;
  try {
    const endpoint = type === "project" ? `/api/projects/${id}/messages` : `/api/messages/direct/${id}`;
    const result = await api(endpoint);
    const messages = result.messages;
    const project = type === "project" ? state.projects.find((item) => String(item.id) === String(id)) : null;
    const title = type === "project" ? project?.title || "Project conversation" : result.conversation.name;
    const marketplaceInquiry = type === "direct" && result.conversation.kind === "marketplace";
    const heading = marketplaceInquiry ? `Conversation with ${title}` : title;
    const listingContext = marketplaceInquiry && result.conversation.listingTitle
      ? `<a class="chat-listing-context" href="${esc(result.conversation.listingUrl)}" target="_blank" rel="noopener noreferrer"><span>About ${esc(result.conversation.listingTitle)}</span><strong>${esc(result.conversation.listingPrice || "")}</strong></a>`
      : "";
    const callAvailable = type === "project" || state.user.isAdmin;
    const content = $("#main-content");
    content.innerHTML = `<button id="back-projects" class="mb-5 text-sm font-bold text-violet-700">← Back</button>
      <div class="chat-heading-row">
        <div><div class="section-kicker">${type === "project" ? "Private project chat" : marketplaceInquiry ? "Private marketplace inquiry" : `Direct conversation · ${esc(result.conversation.role)}`}</div><h1 class="page-heading mt-2">${esc(heading)}</h1>${listingContext}</div>
        
      </div>
      <div id="voice-panel" class="voice-panel hidden" role="status" aria-live="polite">
        <div class="voice-panel-copy"><span class="voice-live-dot"></span><span id="voice-status-label"></span></div>
        <div id="voice-incoming-actions" class="voice-actions hidden">
          <button id="voice-accept-button" class="voice-accept-button" type="button">Accept</button>
          <button id="voice-decline-button" class="voice-decline-button" type="button">Decline</button>
        </div>
        <div class="voice-actions">
          <button id="voice-mute-button" class="voice-control-button hidden" type="button">Mute</button>
          <button id="voice-end-button" class="voice-end-button hidden" type="button">End call</button>
        </div>
      </div>
      <audio id="remote-audio" autoplay></audio>
      <section class="surface chat-box mt-5 max-w-3xl"><div id="chat-messages" class="chat-messages">${messages.map(renderMessage).join("") || `<p id="chat-empty" class="mt-24 text-center text-sm text-slate-400">Say hello and get the conversation started.</p>`}</div>
        <div id="chat-typing-indicator" class="chat-typing-indicator hidden" role="status" aria-live="polite" aria-atomic="true"></div>
        <div id="chat-image-preview" class="chat-image-preview hidden"><img id="chat-image-preview-picture" alt="Selected image preview"><button id="chat-image-clear" class="quiet-button" type="button">Remove image</button></div>
        <form id="chat-form" class="chat-form border-t border-slate-100 p-3"><label class="image-attach-button" title="Attach an image">▧<input name="image" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Attach an image"></label><input name="body" class="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" maxlength="2000" placeholder="Write a message…" autocomplete="off"><button class="primary-button !px-4 !py-2 !text-xs" type="submit">Send</button></form>
        <div class="voice-note-toolbar">
          <div class="voice-note-actions"><button id="voice-record-button" class="voice-note-button" type="button" disabled><span aria-hidden="true">●</span> Record voice note</button><span id="voice-note-status" class="voice-note-status" role="status">Up to 2 minutes · 5 MB maximum</span></div>
          <div id="voice-note-preview" class="voice-note-preview hidden"><audio id="voice-note-preview-audio" controls aria-label="Preview your voice note"></audio><button id="voice-note-send" class="primary-button !px-3 !py-2 !text-xs" type="button">Send voice note</button><button id="voice-note-discard" class="quiet-button" type="button">Discard</button></div>
          
          ${callAvailable ? `<button id="voice-call-button" class="voice-call-button" type="button" disabled><span aria-hidden="true">☎</span> Voice call</button>` : ""}
        </div>
      </section>
      <p class="voice-privacy-note">${type === "project"
        ? "The client and assigned programmer can both send voice notes in this project chat."
        : `Private one-to-one conversation with ${esc(title)}. Only you and ${esc(title)} can see these messages.`} Voice notes are saved in chat and can be deleted. Voice calls are peer-to-peer and are not recorded. Allow microphone access when prompted.</p>`;
    $("#back-projects").addEventListener("click", () => {
      closeProjectChat();
      loadPage();
    });
    $("#chat-form").addEventListener("submit", sendMessage);
    $("#chat-form").elements.body.addEventListener("input", handleChatTyping);
    $("#chat-form").elements.body.addEventListener("blur", stopChatTyping);
    $("#chat-messages").addEventListener("click", (event) => {
      const voiceButton = event.target.closest("[data-voice-toggle]");
      if (voiceButton) {
        toggleChatAudio(voiceButton);
        return;
      }
      const button = event.target.closest("[data-delete-message]");
      if (button) deleteMessage(button.dataset.deleteMessage);
    });
    $("#chat-messages").addEventListener("input", (event) => {
      const seek = event.target.closest("[data-voice-seek]");
      if (!seek) return;
      const audio = seek.closest("[data-voice-player]")?.querySelector(".chat-audio");
      if (!audio || !Number.isFinite(audio.duration)) return;
      audio.currentTime = audio.duration * Number(seek.value) / 100;
      updateChatAudioPlayer(audio);
    });
    for (const eventName of ["loadedmetadata", "timeupdate", "play", "pause", "ended"]) {
      $("#chat-messages").addEventListener(eventName, (event) => {
        if (event.target instanceof HTMLAudioElement && event.target.classList.contains("chat-audio")) {
          updateChatAudioPlayer(event.target);
        }
      }, true);
    }
    $("#chat-form").elements.image.addEventListener("change", previewChatImage);
    $("#chat-image-clear").addEventListener("click", clearChatImage);
    $("#voice-record-button").addEventListener("click", toggleVoiceRecording);
    $("#voice-note-send").addEventListener("click", sendVoiceNote);
    $("#voice-note-discard").addEventListener("click", clearVoiceNote);
    const socket = io();
    state.socket = socket;
    state.projectJoined = false;
    $("#voice-call-button")?.addEventListener("click", startVoiceCall);
    $("#voice-accept-button").addEventListener("click", acceptVoiceCall);
    $("#voice-decline-button").addEventListener("click", declineVoiceCall);
    $("#voice-end-button").addEventListener("click", () => finishVoiceCall(true));
    $("#voice-mute-button").addEventListener("click", toggleVoiceMute);
    socket.on("connect_error", (error) => notify(error.message, true));
    socket.on("voice-offer", handleVoiceOffer);
    socket.on("voice-answer", handleVoiceAnswer);
    socket.on("voice-ice-candidate", handleVoiceCandidate);
    socket.on("voice-ended", (payload) => {
      if (!matchesVoiceIdentity(payload)) return;
      finishVoiceCall(false);
      notify("The voice call ended.");
    });
    socket.on("voice-declined", (payload) => {
      if (!matchesVoiceIdentity(payload)) return;
      finishVoiceCall(false);
      notify("The call was declined.");
    });
    socket.emit(type === "project" ? "join-project" : "join-direct-conversation", id, (result) => {
      if (state.socket !== socket) return;
      if (result && result.error) {
        notify(result.error, true);
        return;
      }
      state.projectJoined = true;
      $("#voice-record-button").disabled = false;
      updateVoicePanel();
    });
    bindChatTyping(socket);
    socket.on("new-message", (message) => {
      if (state.activeChatType === "project" && String(message.project_id) === String(state.activeChatId)) appendMessage(message);
    });
    socket.on("message-deleted", (message) => {
      if (state.activeChatType === "project" && String(message.project_id) === String(state.activeChatId)) replaceMessage(message);
    });
    socket.on("new-direct-message", (message) => {
      if (state.activeChatType === "direct" && Number(message.conversationId) === Number(state.activeChatId)) appendMessage(message);
    });
    socket.on("direct-message-deleted", (message) => {
      if (state.activeChatType === "direct" && Number(message.conversationId) === Number(state.activeChatId)) replaceMessage(message);
    });
    scrollChat();
  } catch (error) {
    notify(error.message, true);
  }
}

function previewChatImage(event) {
  const file = event.currentTarget.files[0];
  if (!file) return clearChatImage();
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
    clearChatImage();
    return notify("Choose a JPEG, PNG, or WebP image no larger than 2 MB.", true);
  }
  $("#chat-image-preview-picture").src = URL.createObjectURL(file);
  $("#chat-image-preview").classList.remove("hidden");
}

function clearChatImage() {
  const form = $("#chat-form");
  if (form) form.elements.image.value = "";
  $("#chat-image-preview-picture")?.removeAttribute("src");
  $("#chat-image-preview")?.classList.add("hidden");
}

function voiceNoteMimeType() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
  return ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg"]
    .find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function releaseVoiceStream() {
  if (voiceNote.stream) voiceNote.stream.getTracks().forEach((track) => track.stop());
  voiceNote.stream = null;
}

function clearVoiceNote() {
  clearInterval(voiceNote.timer);
  clearTimeout(voiceNote.maxTimer);
  voiceNote.timer = null;
  voiceNote.maxTimer = null;
  if (voiceNote.recorder) {
    voiceNote.discarding = true;
    if (voiceNote.recorder.state === "recording") voiceNote.recorder.stop();
  } else {
    voiceNote.chunks = [];
    voiceNote.discarding = false;
    releaseVoiceStream();
  }
  voiceNote.blob = null;
  if (voiceNote.previewUrl) URL.revokeObjectURL(voiceNote.previewUrl);
  voiceNote.previewUrl = null;
  $("#voice-note-preview-audio")?.removeAttribute("src");
  $("#voice-note-preview-audio")?.load();
  $("#voice-note-preview")?.classList.add("hidden");
  const recordButton = $("#voice-record-button");
  if (recordButton) {
    recordButton.textContent = "● Record voice note";
    recordButton.classList.remove("recording");
    recordButton.disabled = !state.projectJoined;
  }
  const status = $("#voice-note-status");
  if (status) status.textContent = "Up to 2 minutes · 5 MB maximum";
}

function toggleVoiceRecording() {
  if (voiceNote.starting) return;
  if (voiceNote.recorder && voiceNote.recorder.state === "recording") {
    stopVoiceRecording();
    return;
  }
  startVoiceRecording().catch((error) => {
    notify(error.message || "Could not start voice recording.", true);
    releaseVoiceStream();
    const recordButton = $("#voice-record-button");
    if (recordButton) {
      recordButton.textContent = "● Record voice note";
      recordButton.classList.remove("recording");
      recordButton.disabled = !state.projectJoined;
    }
  });
}

async function startVoiceRecording() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    throw new Error("Voice recording is not supported in this browser.");
  }
  if (voiceNote.blob) clearVoiceNote();
  const mimeType = voiceNoteMimeType();
  if (!mimeType) throw new Error("This browser does not support a compatible voice recording format.");
  const activeType = state.activeChatType;
  const activeId = state.activeChatId;
  voiceNote.starting = true;
  const recordButton = $("#voice-record-button");
  if (recordButton) recordButton.disabled = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    voiceNote.starting = false;
    if (recordButton) recordButton.disabled = !state.projectJoined;
    throw error;
  }
  voiceNote.starting = false;
  if (state.activeChatType !== activeType || Number(state.activeChatId) !== Number(activeId)) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }
  voiceNote.stream = stream;
  voiceNote.chunks = [];
  voiceNote.discarding = false;
  const recorder = new MediaRecorder(stream, { mimeType });
  voiceNote.recorder = recorder;
  voiceNote.startedAt = Date.now();
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data.size) voiceNote.chunks.push(event.data);
  });
  recorder.addEventListener("error", () => {
    notify("Voice recording failed. Check microphone access and try again.", true);
    clearVoiceNote();
  }, { once: true });
  recorder.addEventListener("stop", () => {
    clearInterval(voiceNote.timer);
    clearTimeout(voiceNote.maxTimer);
    voiceNote.timer = null;
    voiceNote.maxTimer = null;
    releaseVoiceStream();
    const wasDiscarded = voiceNote.discarding;
    const actualType = (recorder.mimeType || mimeType).split(";")[0].toLowerCase();
    const blob = new Blob(voiceNote.chunks, { type: actualType });
    voiceNote.recorder = null;
    voiceNote.chunks = [];
    voiceNote.discarding = false;
    const recordButton = $("#voice-record-button");
    if (recordButton) {
      recordButton.textContent = "● Record voice note";
      recordButton.classList.remove("recording");
      recordButton.disabled = !state.projectJoined || (!wasDiscarded && blob.size > 0);
    }
    if (wasDiscarded) return;
    if (!blob.size) {
      notify("No audio was captured. Check microphone access and try again.", true);
      return;
    }
    if (blob.size > MAX_VOICE_NOTE_BYTES) {
      notify("Voice notes may not exceed 5 MB. Record a shorter note and try again.", true);
      const status = $("#voice-note-status");
      if (status) status.textContent = "Up to 2 minutes · 5 MB maximum";
      if (recordButton) recordButton.disabled = !state.projectJoined;
      return;
    }
    voiceNote.blob = blob;
    voiceNote.previewUrl = URL.createObjectURL(blob);
    const previewAudio = $("#voice-note-preview-audio");
    if (previewAudio) previewAudio.src = voiceNote.previewUrl;
    $("#voice-note-preview")?.classList.remove("hidden");
    const elapsed = Math.max(1, Math.round((Date.now() - voiceNote.startedAt) / 1000));
    const status = $("#voice-note-status");
    if (status) status.textContent = `Voice note ready · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  }, { once: true });
  recorder.start(250);
  if (recordButton) {
    recordButton.textContent = "Stop recording";
    recordButton.classList.add("recording");
    recordButton.disabled = false;
  }
  const status = $("#voice-note-status");
  const updateDuration = () => {
    const seconds = Math.floor((Date.now() - voiceNote.startedAt) / 1000);
    if (status) status.textContent = `Recording · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} / 2:00`;
  };
  updateDuration();
  voiceNote.timer = setInterval(updateDuration, 500);
  voiceNote.maxTimer = setTimeout(() => {
    if (voiceNote.recorder === recorder && recorder.state === "recording") {
      notify("Maximum voice note length reached.");
      stopVoiceRecording();
    }
  }, MAX_VOICE_NOTE_MS);
}

function stopVoiceRecording() {
  const recorder = voiceNote.recorder;
  if (!recorder || recorder.state !== "recording") return;
  clearInterval(voiceNote.timer);
  clearTimeout(voiceNote.maxTimer);
  voiceNote.timer = null;
  voiceNote.maxTimer = null;
  const recordButton = $("#voice-record-button");
  if (recordButton) {
    recordButton.textContent = "Preparing voice note…";
    recordButton.disabled = true;
  }
  recorder.stop();
}

async function sendVoiceNote(event) {
  const blob = voiceNote.blob;
  if (!blob) return;
  const button = event.currentTarget;
  const activeType = state.activeChatType;
  const activeId = state.activeChatId;
  const endpoint = activeType === "project"
    ? `/api/projects/${activeId}/messages/voice`
    : `/api/messages/direct/${activeId}/voice`;
  const mime = blob.type.split(";")[0].toLowerCase();
  const extension = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav" }[mime];
  if (!extension) return notify("This voice note format is not supported.", true);
  const form = new FormData();
  form.append("audio", new File([blob], `voice-note.${extension}`, { type: blob.type }));
  button.disabled = true;
  try {
    const result = await api(endpoint, { method: "POST", body: form });
    if (state.activeChatType === activeType && Number(state.activeChatId) === Number(activeId)) {
      appendMessage(result.message);
      clearVoiceNote();
    }
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function deleteMessage(messageId) {
  if (!confirm("Delete this message for everyone? Its image or voice note will also be removed.")) return;
  const endpoint = state.activeChatType === "project"
    ? `/api/projects/${state.activeChatId}/messages/${messageId}`
    : `/api/messages/direct/${state.activeChatId}/messages/${messageId}`;
  try {
    const result = await api(endpoint, { method: "DELETE" });
    replaceMessage(result.message);
  } catch (error) {
    notify(error.message, true);
  }
}

function updateVoicePanel(message) {
  const panel = $("#voice-panel");
  if (!panel) return;
  const status = state.voice.status;
  const active = status !== "idle";
  panel.classList.toggle("hidden", !active);
  panel.classList.toggle("incoming", status === "ringing");
  $("#voice-status-label").textContent = message || ({
    calling: "Calling your project partner…",
    ringing: `Incoming call${state.voice.callerName ? ` from ${state.voice.callerName}` : ""}`,
    connecting: "Connecting voice call…",
    connected: "Voice call connected"
  }[status] || "");
  const callButton = $("#voice-call-button");
  if (callButton) callButton.disabled = !state.projectJoined || active;
  $("#voice-incoming-actions").classList.toggle("hidden", status !== "ringing");
  $("#voice-end-button").classList.toggle("hidden", !active || status === "ringing");
  $("#voice-mute-button").classList.toggle("hidden", status !== "connected");
  $("#voice-mute-button").textContent = state.voice.muted ? "Unmute" : "Mute";
}

function emitVoiceSignal(event, payload, onError) {
  if (!state.socket) return;
  state.socket.emit(event, payload, (result) => {
    if (result && result.error) {
      if (onError) onError(result.error);
      else notify(result.error, true);
    }
  });
}

function voiceIdentity() {
  return state.voice.chatType === "direct"
    ? { conversationId: state.voice.chatId }
    : { projectId: state.voice.chatId };
}

function matchesVoiceIdentity(payload) {
  const direct = payload && payload.conversationId !== undefined;
  return (direct ? "direct" : "project") === state.voice.chatType &&
    Number(direct ? payload.conversationId : payload.projectId) === Number(state.voice.chatId);
}

function createVoicePeerConnection(chatId) {
  const connection = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
  });
  state.voice.peerConnection = connection;
  state.voice.localStream.getAudioTracks().forEach((track) => connection.addTrack(track, state.voice.localStream));
  connection.ontrack = (event) => {
    const audio = $("#remote-audio");
    if (!audio) return;
    audio.srcObject = event.streams[0];
    audio.play().catch(() => notify("Tap the page once to enable incoming call audio.", true));
  };
  connection.onicecandidate = (event) => {
    if (!event.candidate || state.voice.chatId !== chatId) return;
    emitVoiceSignal("voice-ice-candidate", {
      ...voiceIdentity(),
      candidate: event.candidate.toJSON()
    }, (error) => {
      notify(error, true);
      finishVoiceCall(false);
    });
  };
  connection.onconnectionstatechange = () => {
    if (state.voice.peerConnection !== connection) return;
    if (connection.connectionState === "connected") {
      state.voice.status = "connected";
      updateVoicePanel();
    } else if (connection.connectionState === "failed") {
      finishVoiceCall(false);
      notify("The voice call could not connect. Try again on a different network.", true);
    }
  };
  return connection;
}

async function applyPendingVoiceCandidates(connection) {
  const candidates = state.voice.pendingCandidates.splice(0);
  for (const candidate of candidates) await connection.addIceCandidate(candidate);
}

async function startVoiceCall() {
  if (!state.projectJoined || !state.socket) return;
  if (state.activeChatType === "direct" && !state.user.isAdmin) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    notify("Voice calls require microphone support and a secure connection (HTTPS or localhost).", true);
    return;
  }
  state.voice.chatId = state.activeChatId;
  state.voice.chatType = state.activeChatType;
  state.voice.status = "calling";
  updateVoicePanel();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    if (state.voice.status !== "calling") {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    state.voice.localStream = stream;
    const connection = createVoicePeerConnection(state.voice.chatId);
    const offer = await connection.createOffer();
    await connection.setLocalDescription(offer);
    emitVoiceSignal("voice-offer", {
      ...voiceIdentity(),
      offer: connection.localDescription
    }, (error) => {
      finishVoiceCall(false);
      notify(error, true);
    });
  } catch (error) {
    finishVoiceCall(false);
    notify(error.name === "NotAllowedError"
      ? "Microphone access was denied. Allow microphone access and try again."
      : `Could not start the voice call: ${error.message}`, true);
  }
}

async function acceptVoiceCall() {
  const chatId = state.voice.chatId;
  const offer = state.voice.incomingOffer;
  if (!offer || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    declineVoiceCall();
    notify("Voice calls require microphone support and a secure connection (HTTPS or localhost).", true);
    return;
  }
  state.voice.status = "connecting";
  updateVoicePanel("Starting your microphone…");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    if (state.voice.chatId !== chatId || state.voice.status !== "connecting") {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    state.voice.localStream = stream;
    const connection = createVoicePeerConnection(chatId);
    await connection.setRemoteDescription(offer);
    await applyPendingVoiceCandidates(connection);
    const answer = await connection.createAnswer();
    await connection.setLocalDescription(answer);
    emitVoiceSignal("voice-answer", {
      ...voiceIdentity(),
      answer: connection.localDescription
    }, (error) => {
      finishVoiceCall(false);
      notify(error, true);
    });
    updateVoicePanel("Connecting voice call…");
  } catch (error) {
    finishVoiceCall(true);
    notify(error.name === "NotAllowedError"
      ? "Microphone access was denied. Allow microphone access and try again."
      : `Could not accept the voice call: ${error.message}`, true);
  }
}

function handleVoiceOffer(payload) {
  const direct = payload.conversationId !== undefined;
  const chatType = direct ? "direct" : "project";
  const chatId = Number(direct ? payload.conversationId : payload.projectId);
  if (chatType !== state.activeChatType || chatId !== Number(state.activeChatId)) return;
  if (state.voice.status !== "idle") {
    emitVoiceSignal("voice-decline", direct ? { conversationId: chatId } : { projectId: chatId });
    return;
  }
  state.voice = {
    status: "ringing",
    chatId,
    chatType,
    peerConnection: null,
    localStream: null,
    incomingOffer: payload.offer,
    callerName: payload.callerName,
    pendingCandidates: [],
    muted: false
  };
  updateVoicePanel();
}

async function handleVoiceAnswer(payload) {
  if (!matchesVoiceIdentity(payload) || !state.voice.peerConnection) return;
  try {
    await state.voice.peerConnection.setRemoteDescription(payload.answer);
    await applyPendingVoiceCandidates(state.voice.peerConnection);
    state.voice.status = "connecting";
    updateVoicePanel();
  } catch (error) {
    finishVoiceCall(false);
    notify(`Could not connect the voice call: ${error.message}`, true);
  }
}

async function handleVoiceCandidate(payload) {
  if (!matchesVoiceIdentity(payload)) return;
  try {
    if (!state.voice.peerConnection || !state.voice.peerConnection.remoteDescription) {
      state.voice.pendingCandidates.push(payload.candidate);
    } else {
      await state.voice.peerConnection.addIceCandidate(payload.candidate);
    }
  } catch (error) {
    notify(`Could not establish the voice connection: ${error.message}`, true);
  }
}

function declineVoiceCall() {
  if (state.voice.chatId) emitVoiceSignal("voice-decline", voiceIdentity());
  finishVoiceCall(false);
}

function toggleVoiceMute() {
  const track = state.voice.localStream && state.voice.localStream.getAudioTracks()[0];
  if (!track) return;
  state.voice.muted = !state.voice.muted;
  track.enabled = !state.voice.muted;
  updateVoicePanel();
}

function finishVoiceCall(notifyPeer = true) {
  const chatId = state.voice.chatId;
  if (notifyPeer && chatId && state.socket && state.voice.status !== "idle") {
    emitVoiceSignal("voice-end", voiceIdentity());
  }
  if (state.voice.peerConnection) {
    state.voice.peerConnection.ontrack = null;
    state.voice.peerConnection.onicecandidate = null;
    state.voice.peerConnection.onconnectionstatechange = null;
    state.voice.peerConnection.close();
  }
  if (state.voice.localStream) state.voice.localStream.getTracks().forEach((track) => track.stop());
  const audio = $("#remote-audio");
  if (audio) audio.srcObject = null;
  state.voice = {
    status: "idle",
    chatId: null,
    chatType: null,
    peerConnection: null,
    localStream: null,
    incomingOffer: null,
    pendingCandidates: [],
    muted: false
  };
  updateVoicePanel();
}

function closeProjectChat() {
  stopChatTyping();
  clearTimeout(state.typingIndicatorTimer);
  state.typingIndicatorTimer = null;
  clearChatTypingIndicator();
  clearVoiceNote();
  finishVoiceCall(true);
  if (state.socket) state.socket.disconnect();
  state.socket = null;
  state.projectJoined = false;
  state.activeChatId = null;
  state.activeChatType = null;
}

function chatSocketIdentity() {
  return state.activeChatType === "project"
    ? { projectId: state.activeChatId }
    : { conversationId: state.activeChatId };
}

function activeConversationMatches(payload) {
  if (state.activeChatType === "project") return Number(payload.projectId) === Number(state.activeChatId);
  return state.activeChatType === "direct" && Number(payload.conversationId) === Number(state.activeChatId);
}

function handleChatTyping(event) {
  const input = event.currentTarget;
  if (!input.value.trim()) return stopChatTyping();
  if (state.socket && state.projectJoined && !state.typingSent) {
    state.socket.emit("chat-typing", chatSocketIdentity());
    state.typingSent = true;
  }
  clearTimeout(state.typingStopTimer);
  state.typingStopTimer = setTimeout(stopChatTyping, 1600);
}

function stopChatTyping() {
  clearTimeout(state.typingStopTimer);
  state.typingStopTimer = null;
  if (state.typingSent && state.socket && state.projectJoined) {
    state.socket.emit("chat-stop-typing", chatSocketIdentity());
  }
  state.typingSent = false;
}

function clearChatTypingIndicator() {
  const indicator = $("#chat-typing-indicator");
  if (!indicator) return;
  indicator.textContent = "";
  indicator.classList.add("hidden");
}

function showChatTypingIndicator(senderName) {
  const indicator = $("#chat-typing-indicator");
  if (!indicator) return;
  indicator.replaceChildren();
  const label = document.createElement("span");
  label.textContent = `${senderName} is typing`;
  const dots = document.createElement("span");
  dots.className = "typing-indicator-dots";
  dots.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 3; index += 1) {
    dots.append(document.createElement("i"));
  }
  indicator.append(label, dots);
  indicator.classList.remove("hidden");
  clearTimeout(state.typingIndicatorTimer);
  state.typingIndicatorTimer = setTimeout(clearChatTypingIndicator, 2600);
}

function bindChatTyping(socket) {
  socket.on("chat-partner-typing", (payload) => {
    if (state.socket !== socket || !activeConversationMatches(payload) || Number(payload.senderId) === Number(state.user.id)) return;
    showChatTypingIndicator(payload.senderName || "Your chat partner");
  });
  socket.on("chat-partner-stopped-typing", (payload) => {
    if (state.socket === socket && activeConversationMatches(payload)) {
      clearTimeout(state.typingIndicatorTimer);
      state.typingIndicatorTimer = null;
      clearChatTypingIndicator();
    }
  });
  socket.on("disconnect", () => {
    if (state.socket !== socket) return;
    state.typingSent = false;
    clearTimeout(state.typingStopTimer);
    state.typingStopTimer = null;
    clearChatTypingIndicator();
  });
}

function renderMessage(message) {
  const senderId = message.senderId ?? message.sender_id;
  const senderName = message.senderName ?? message.sender_name;
  const createdAt = message.createdAt ?? message.created_at;
  const deletedAt = message.deletedAt ?? message.deleted_at;
  const imageUrl = message.imageUrl ?? message.image_url;
  const audioUrl = message.audioUrl ?? message.audio_url;
  const mine = Number(senderId) === Number(state.user.id);
  const image = imageUrl ? `<a href="${esc(imageUrl)}" target="_blank" rel="noopener noreferrer"><img class="chat-image" src="${esc(imageUrl)}" alt="Image shared in chat" loading="lazy"></a>` : "";
  const audio = audioUrl ? `<div class="chat-voice-player" data-voice-player>
    <button class="chat-voice-toggle" data-voice-toggle type="button" aria-label="Play voice note">▶</button>
    <div class="chat-voice-controls">
      <input class="chat-voice-seek" data-voice-seek type="range" min="0" max="100" step="0.1" value="0" aria-label="Voice note position" disabled>
      <div class="chat-voice-times"><span>Voice note</span><span><time data-voice-current>0:00</time> / <time data-voice-duration>0:00</time></span></div>
    </div>
    <audio class="chat-audio" src="${esc(audioUrl)}" preload="metadata" aria-hidden="true" tabindex="-1"></audio>
  </div>` : "";
  const content = deletedAt
    ? `<p class="italic text-slate-400">This message was deleted.</p>`
    : `${message.body ? `<p class="whitespace-pre-wrap">${esc(message.body)}</p>` : ""}${image}${audio}${mine ? `<button class="chat-delete-button" data-delete-message="${message.id}" type="button">Delete for everyone</button>` : ""}`;
  return `<article class="chat-message ${mine ? "mine" : ""}" data-message-id="${message.id}"><div class="chat-meta">${mine ? "You" : esc(senderName)} · ${new Date(`${createdAt}Z`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div>${content}</article>`;
}

function formatChatAudioTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const wholeSeconds = Math.floor(seconds);
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, "0")}`;
}

function updateChatAudioPlayer(audio) {
  const player = audio.closest("[data-voice-player]");
  if (!player) return;
  const seek = player.querySelector("[data-voice-seek]");
  const toggle = player.querySelector("[data-voice-toggle]");
  const duration = player.querySelector("[data-voice-duration]");
  const current = player.querySelector("[data-voice-current]");
  const hasDuration = Number.isFinite(audio.duration) && audio.duration > 0;
  if (seek) {
    seek.disabled = !hasDuration;
    seek.value = hasDuration ? String(audio.currentTime / audio.duration * 100) : "0";
  }
  if (duration) duration.textContent = formatChatAudioTime(audio.duration);
  if (current) current.textContent = formatChatAudioTime(audio.currentTime);
  if (toggle) {
    const playing = !audio.paused && !audio.ended;
    toggle.textContent = playing ? "Ⅱ" : "▶";
    toggle.setAttribute("aria-label", playing ? "Pause voice note" : "Play voice note");
  }
  player.classList.toggle("playing", !audio.paused && !audio.ended);
}

function toggleChatAudio(button) {
  const player = button.closest("[data-voice-player]");
  const audio = player && player.querySelector(".chat-audio");
  if (!audio) return;
  if (!audio.paused) {
    audio.pause();
    return;
  }
  $("#chat-messages").querySelectorAll(".chat-audio").forEach((otherAudio) => {
    if (otherAudio !== audio) otherAudio.pause();
  });
  if (audio.ended) audio.currentTime = 0;
  audio.play().catch((error) => notify(error.message || "Could not play this voice note.", true));
}

function appendMessage(message) {
  $("#chat-empty")?.remove();
  clearTimeout(state.typingIndicatorTimer);
  state.typingIndicatorTimer = null;
  clearChatTypingIndicator();
  if ($(`[data-message-id="${message.id}"]`, $("#chat-messages"))) return;
  $("#chat-messages")?.insertAdjacentHTML("beforeend", renderMessage(message));
  scrollChat();
}

function replaceMessage(message) {
  const current = $(`[data-message-id="${message.id}"]`, $("#chat-messages"));
  if (current) current.outerHTML = renderMessage(message);
}

function scrollChat() {
  const box = $("#chat-messages");
  if (box) box.scrollTop = box.scrollHeight;
}

async function sendMessage(event) {
  event.preventDefault();
  stopChatTyping();
  const form = event.currentTarget;
  const body = form.elements.body.value.trim();
  const image = form.elements.image.files[0];
  if (!body && !image) return notify("Write a message or attach an image.", true);
  const button = form.querySelector("button");
  button.disabled = true;
  const endpoint = state.activeChatType === "project"
    ? `/api/projects/${state.activeChatId}/messages`
    : `/api/messages/direct/${state.activeChatId}`;
  try {
    const result = await api(endpoint, { method: "POST", body: new FormData(form) });
    appendMessage(result.message);
    form.elements.body.value = "";
    clearChatImage();
    form.elements.body.focus();
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
}

document.querySelectorAll(".auth-tab").forEach((tab) => tab.addEventListener("click", () => activateAuthTab(tab)));
document.querySelectorAll("[data-open-register]").forEach((button) => button.addEventListener("click", () => {
  const registerTab = $('.auth-tab[data-tab="register"]');
  const role = button.dataset.role;
  if (role) {
    $("select[name=role]").value = role;
    $("#profile-fields").classList.toggle("hidden", role === "client");
  }
  activateAuthTab(registerTab);
  $("#auth-tabs").scrollIntoView({ behavior: "smooth", block: "center" });
}));

$("select[name=role]").addEventListener("change", (event) => {
  $("#profile-fields").classList.toggle("hidden", event.target.value === "client");
});

$("#forgot-password-link").addEventListener("click", () => showAuthPanel("forgot-panel"));
document.querySelectorAll("[data-auth-back]").forEach((button) => button.addEventListener("click", showAuth));

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    state.user = result.user;
    state.page = "feed";
    showApp();
  } catch (error) {
    if (error.code === "EMAIL_NOT_VERIFIED") {
      $("#resend-verification-form").elements.email.value = form.elements.email.value;
      $("#verify-message").textContent = error.message;
      showAuthPanel("verify-panel");
      return;
    }
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const formData = Object.fromEntries(new FormData(event.currentTarget));
    const result = await api("/api/auth/register", { method: "POST", body: JSON.stringify(formData) });
    $("#resend-verification-form").elements.email.value = formData.email;
    $("#verify-message").textContent = result.message;
    showAuthPanel("verify-panel");
  } catch (error) {
    if (error.code === "VERIFICATION_EMAIL_FAILED") {
      $("#resend-verification-form").elements.email.value = formData.email;
      $("#verify-message").textContent = error.message;
      showAuthPanel("verify-panel");
      return;
    }
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#forgot-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const result = await api("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    notify(result.message);
    form.reset();
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#reset-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const password = form.elements.password.value;
  if (password !== form.elements.confirmPassword.value) {
    return notify("The passwords do not match.", true);
  }
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const result = await api("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token: passwordResetToken, password })
    });
    passwordResetToken = "";
    notify(result.message);
    form.reset();
    history.replaceState(null, "", location.pathname);
    showAuth();
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#resend-verification-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const result = await api("/api/auth/resend-verification", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))
    });
    $("#verify-message").textContent = result.message;
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#logout-button").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
  } catch (error) {
    notify(error.message, true);
  }
  leaveGeneralChat();
  state.user = null;
  state.activeChatId = null;
  showAuth();
});

async function boot() {
  try {
    localStorage.removeItem("buildbridge_token");
  } catch {
    // Authentication no longer depends on browser storage.
  }
  showAuth();
  const query = new URLSearchParams(location.search);
  const verificationToken = query.get("verify");
  passwordResetToken = query.get("reset") || "";
  if (verificationToken) {
    history.replaceState(null, "", location.pathname);
    showAuthPanel("verify-panel");
    $("#verify-message").textContent = "Verifying your email address…";
    try {
      const result = await api("/api/auth/verify-email", {
        method: "POST",
        body: JSON.stringify({ token: verificationToken })
      });
      $("#verify-message").textContent = result.message;
    } catch (error) {
      $("#verify-message").textContent = error.message;
    }
    return;
  }
  if (passwordResetToken) {
    showAuthPanel("reset-panel");
    return;
  }
  try {
    const result = await api("/api/me");
    state.user = result.user;
    state.page = "feed";
    showApp();
  } catch {
    showAuth();
  }
}

boot();
