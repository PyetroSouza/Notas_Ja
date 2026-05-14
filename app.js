'use strict';

const Store = (() => {
  const KEYS = {
    tasks:'tf_tasks', nextId:'tf_nextId',
    theme:'tf_theme', sort:'tf_sort', filter:'tf_filter', priFilter:'tf_priFilter'
  };
  const load = (k, fb) => { try { const v=localStorage.getItem(KEYS[k]); return v!==null?JSON.parse(v):fb; } catch { return fb; } };
  const save = (k, v)  => { try { localStorage.setItem(KEYS[k], JSON.stringify(v)); } catch {} };
  return { load, save, KEYS };
})();

const State = {
  tasks: Store.load('tasks', [
    { id:1, title:'Revisar relatório do projeto', desc:'Verificar seção 3 e conclusões', tag:'trabalho', due:'2026-05-15', priority:'high',   done:false, order:0 },
    { id:2, title:'Ligar para o dentista',        desc:'', tag:'saúde',    due:'',           priority:'medium', done:false, order:1 },
    { id:3, title:'Comprar mantimentos',          desc:'', tag:'pessoal',  due:'2026-05-11', priority:'low',    done:true,  order:2 },
  ]),
  nextId:    Store.load('nextId', 4),
  filter:    Store.load('filter',    'all'),
  priFilter: Store.load('priFilter', ''),      // '' | 'high' | 'medium' | 'low'
  sort:      Store.load('sort',      'smart'),
  search:    '',
  editingId: null,
  selPriority: 'low',

  persist() {
    Store.save('tasks',     this.tasks);
    Store.save('nextId',    this.nextId);
    Store.save('filter',    this.filter);
    Store.save('priFilter', this.priFilter);
    Store.save('sort',      this.sort);
  }
};
const H = {
  esc: s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'),

  fmtDate(iso) {
    if (!iso) return '';
    const [y,m,d] = iso.split('-').map(Number);
    return new Date(y,m-1,d).toLocaleDateString('pt-BR',{day:'numeric',month:'short'});
  },

  /* Returns 'overdue' | 'today' | 'future' | '' */
  dueStatus(iso) {
    if (!iso) return '';
    const [y,m,d] = iso.split('-').map(Number);
    const due = new Date(y,m-1,d);
    const today = new Date(); today.setHours(0,0,0,0);
    if (+due < +today) return 'overdue';
    if (+due === +today) return 'today';
    return 'future';
  },

  /* Validates that the date actually exists in the calendar */
  isValidDate(iso) {
    if (!iso) return true;
    const [y,m,d] = iso.split('-').map(Number);
    if (!y||!m||!d) return false;
    const dt = new Date(y,m-1,d);
    return dt.getFullYear()===y && dt.getMonth()===m-1 && dt.getDate()===d;
  },

  PRI_W: { high:0, medium:1, low:2 },

  /* "smart" sort: overdue + high first, then by due, then by creation order */
  smartScore(t) {
    const s = H.dueStatus(t.due);
    const urgency = s==='overdue'?0 : s==='today'?1 : 2;
    const pri = H.PRI_W[t.priority];
    return urgency*10 + pri;
  },

  /* Apply the chosen sort to an array (non-mutating) */
  sorted(arr, sortKey) {
    const cp = [...arr];
    if (sortKey==='manual') return cp.sort((a,b)=>(a.order??0)-(b.order??0));
    if (sortKey==='smart')    return cp.sort((a,b)=>H.smartScore(a)-H.smartScore(b));
    if (sortKey==='priority') return cp.sort((a,b)=>H.PRI_W[a.priority]-H.PRI_W[b.priority]);
    if (sortKey==='due') {
      return cp.sort((a,b)=>{
        if (!a.due&&!b.due) return 0;
        if (!a.due) return 1; if (!b.due) return -1;
        return a.due.localeCompare(b.due);
      });
    }
    if (sortKey==='alpha') return cp.sort((a,b)=>a.title.localeCompare(b.title,'pt-BR'));
    return cp;
  },

  /* Highlight search query inside text */
  highlight(text, query) {
    if (!query) return H.esc(text);
    const safe = query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return H.esc(text).replace(new RegExp(`(${safe})`,'gi'),'<mark>$1</mark>');
  }
};

/* ══════════════════════════════════════════════════════
   M4 · DOM REFS — cached once
══════════════════════════════════════════════════════ */
const $ = id => document.getElementById(id);
const DOM = {
  emptyState:    $('emptyState'),
  emptyFilter:   $('emptyFilter'),
  taskListEl:    $('taskList'),
  pendingList:   $('pendingList'),
  doneList:      $('doneList'),
  doneLabel:     $('doneLabel'),
  pendingLabel:  $('sectionPendingLabel'),
  pendingCount:  $('pendingCount'),
  doneCount:     $('doneCount'),
  counterPill:   $('counterPill'),
  progressWrap:  $('progressWrap'),
  progressFill:  $('progressFill'),
  progressPct:   $('progressPct'),
  progressText:  $('progressText'),
  fabBtn:        $('fabBtn'),
  backdrop:      $('modalBackdrop'),
  modal:         $('modal'),
  modalTitle:    $('modalTitle'),
  cancelBtn:     $('cancelBtn'),
  closeBtnTop:   $('closeBtnTop'),
  saveBtn:       $('saveBtn'),
  fTitle:        $('fTitle'),
  fDesc:         $('fDesc'),
  fTag:          $('fTag'),
  fDue:          $('fDue'),
  titleErr:      $('titleErr'),
  dueErr:        $('dueErr'),
  toast:         $('toast'),
  themeToggle:   $('themeToggle'),
  themeColorMeta:$('themeColorMeta'),
  pills:         document.querySelectorAll('.priority-pill'),
  filterTabs:    document.querySelectorAll('.filter-tab'),
  sortBtn:       $('sortBtn'),
  sortMenu:      $('sortMenu'),
  sortOptions:   document.querySelectorAll('.sort-option'),
  pfChips:       document.querySelectorAll('.pf-chip'),
  searchInput:   $('searchInput'),
  searchClear:   $('searchClear'),
  searchDropdown:    $('searchDropdown'),
  searchDropdownList:$('searchDropdownList'),
};

/* ══════════════════════════════════════════════════════
   M5 · RENDER — only function writing to task DOM
══════════════════════════════════════════════════════ */
const Render = {
  cardHTML(t, i) {
    const status  = H.dueStatus(t.due);
    const dcls    = status==='overdue'?' overdue':status==='today'?' today':'';
    const dlabel  = status==='overdue'?' · atrasado':status==='today'?' · hoje':'';
    const q       = State.search.toLowerCase();

    const titleHtml = H.highlight(t.title, q);
    const dueFmt = t.due ? `
      <span class="task-due${dcls}">
        <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="3"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
        ${H.fmtDate(t.due)}${dlabel}
      </span>` : '';
    const tagFmt  = t.tag  ? `<span class="task-tag">${H.highlight(t.tag, q)}</span>` : '';
    const descFmt = t.desc ? `<div class="task-desc-preview">${H.highlight(t.desc, q)}</div>` : '';
    const delay   = Math.min(i*0.04, 0.22).toFixed(2);

    return `
    <div class="task-card${t.done?' done':''}"
      data-priority="${t.priority}" data-id="${t.id}"
      role="listitem" tabindex="0" style="animation-delay:${delay}s"
      aria-label="${H.esc(t.title)}${t.done?', concluída':''}">
      <!-- drag handle -->
      <button class="drag-handle" data-id="${t.id}" aria-label="Mover tarefa" tabindex="-1">
        <svg viewBox="0 0 24 24"><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="18" x2="16" y2="18"/></svg>
      </button>
      <button class="task-check" data-id="${t.id}"
        aria-label="${t.done?'Reabrir':'Concluir'}: ${H.esc(t.title)}" aria-pressed="${t.done}">
        <div class="check-box" aria-hidden="true">
          <svg viewBox="0 0 12 12"><polyline points="1.5,6 5,9.5 10.5,2.5"/></svg>
        </div>
      </button>
      <div class="task-body">
        <div class="task-title">${titleHtml}</div>
        ${descFmt}
        ${tagFmt||dueFmt?`<div class="task-meta">${tagFmt}${dueFmt}</div>`:''}
      </div>
      <!-- swipe delete indicator -->
      <div class="swipe-hint" aria-hidden="true">
        <svg viewBox="0 0 24 24"><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
      </div>
      <div class="card-actions">
        <button class="task-edit"   data-edit="${t.id}" aria-label="Editar: ${H.esc(t.title)}">
          <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        </button>
        <button class="task-delete" data-del="${t.id}"  aria-label="Remover: ${H.esc(t.title)}">
          <svg viewBox="0 0 24 24"><polyline points="3,6 5,6 21,6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
        </button>
      </div>
    </div>`;
  },

  all() {
    const { tasks, filter, priFilter, sort, search } = State;

    /* ── filter chain ── */
    let list = tasks.slice();

    // status filter
    if (filter==='pending') list = list.filter(t=>!t.done);
    else if (filter==='done') list = list.filter(t=>t.done);

    // priority filter
    if (priFilter) list = list.filter(t=>t.priority===priFilter);

    // text search (title + desc + tag)
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(t =>
        t.title.toLowerCase().includes(q) ||
        (t.desc||'').toLowerCase().includes(q) ||
        (t.tag||'').toLowerCase().includes(q)
      );
    }

    // sort
    list = H.sorted(list, sort);

    /* ── progress (always over ALL tasks, ignoring filters) ── */
    const allDone  = tasks.filter(t=>t.done);
    const allPend  = tasks.filter(t=>!t.done);
    const total    = tasks.length;
    const pct      = total ? Math.round(allDone.length/total*100) : 0;

    /* counter pill — pending count ignoring filters */
    const p = allPend.length;
    DOM.counterPill.textContent = p===0&&total>0?'Tudo pronto ✓':`${p} ${p===1?'tarefa':'tarefas'}`;

    /* progress bar */
    if (total>0) {
      DOM.progressWrap.classList.add('visible');
      DOM.progressWrap.setAttribute('aria-valuenow', pct);
      DOM.progressFill.style.width = pct+'%';
      DOM.progressPct.textContent  = pct+'%';
      DOM.progressText.textContent = `${allDone.length} de ${total} concluída${allDone.length!==1?'s':''}`;
    } else {
      DOM.progressWrap.classList.remove('visible');
    }

    /* empty (no tasks at all) */
    if (total===0) {
      DOM.emptyState.classList.add('visible');
      DOM.taskListEl.hidden = true;
      return;
    }
    DOM.emptyState.classList.remove('visible');
    DOM.taskListEl.hidden = false;

    /* split filtered list into pending/done sections */
    const pending = list.filter(t=>!t.done);
    const done    = list.filter(t=> t.done);
    const none    = pending.length===0 && done.length===0;

    DOM.emptyFilter.classList.toggle('visible', none);
    DOM.pendingLabel.hidden = pending.length===0;
    DOM.doneLabel.hidden    = done.length===0;
    DOM.pendingCount.textContent = pending.length;
    DOM.doneCount.textContent    = done.length;

    /* render HTML */
    DOM.pendingList.innerHTML = pending.map((t,i)=>this.cardHTML(t,i)).join('');
    DOM.doneList.innerHTML    = done.map((t,i)=>this.cardHTML(t,i)).join('');

    /* attach swipe gesture to every new card — arrow fn prevents forEach signature bug */
    DOM.taskListEl.querySelectorAll('.task-card').forEach(card => Swipe.attach(card));
    /* attach drag-and-drop handles */
    DnD.attachAll();
  }
};

/* ══════════════════════════════════════════════════════
   M6 · ACTIONS — mutations → persist → render
══════════════════════════════════════════════════════ */
const Actions = {
  toggle(id) {
    const t = State.tasks.find(x=>x.id===id);
    if (!t) return;
    t.done = !t.done;
    State.persist();
    Render.all();
    if (t.done) Toast.show('Concluída 🎉');
  },

  delete(id, cardEl) {
    cardEl.classList.add('removing');
    const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur').trim())*1000 || 220;
    setTimeout(()=>{
      State.tasks = State.tasks.filter(x=>x.id!==id);
      State.persist();
      Render.all();
      Toast.show('Tarefa removida');
    }, ms+20);
  },

  save(data) {
    if (State.editingId!==null) {
      const t = State.tasks.find(x=>x.id===State.editingId);
      if (t) Object.assign(t, data);
    } else {
      /* new task gets highest manual order */
      const maxOrder = State.tasks.reduce((m,t)=>Math.max(m,t.order??0),0);
      State.tasks.unshift({ id:State.nextId++, done:false, order:maxOrder+1, ...data });
    }
    State.persist();
    Render.all();
  },

  /* reorder after drag (manual sort) */
  reorder(fromId, toId) {
    if (fromId === toId) return;
    // normalize order values across all tasks to ensure they're unique
    State.tasks.forEach((t, i) => { t.order = i; });
    const from = State.tasks.find(x => x.id === fromId);
    const to   = State.tasks.find(x => x.id === toId);
    if (!from || !to) return;
    const tmp = from.order; from.order = to.order; to.order = tmp;
    State.sort = 'manual';
    SortMenu.select('manual', false);
    State.persist();
    Render.all();
  },

  setFilter(f) { State.filter=f; State.persist(); Render.all(); },
  setPriFilter(p) { State.priFilter = State.priFilter===p?'':p; State.persist(); Render.all(); },
  setSort(s)   { State.sort=s;   State.persist(); Render.all(); }
};

/* ══════════════════════════════════════════════════════
   M7 · MODAL
══════════════════════════════════════════════════════ */
const Modal = {
  lastFocus: null,

  open(task=null) {
    State.editingId = task ? task.id : null;
    DOM.modalTitle.textContent = task ? 'Editar tarefa' : 'Nova tarefa';
    DOM.saveBtn.textContent    = task ? 'Salvar alterações' : 'Salvar tarefa';

    task ? this._fill(task) : this._reset();

    this.lastFocus = document.activeElement;
    DOM.backdrop.classList.add('active');
    DOM.backdrop.setAttribute('aria-hidden','false');
    DOM.fabBtn.classList.add('open');
    DOM.fabBtn.setAttribute('aria-expanded','true');
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(()=>DOM.fTitle.focus());
  },

  close() {
    DOM.backdrop.classList.remove('active');
    DOM.backdrop.setAttribute('aria-hidden','true');
    DOM.fabBtn.classList.remove('open');
    DOM.fabBtn.setAttribute('aria-expanded','false');
    document.body.style.overflow = '';
    this._reset();
    State.editingId = null;
    this.lastFocus?.focus();
  },

  _fill(t) {
    DOM.fTitle.value = t.title;
    DOM.fDesc.value  = t.desc  || '';
    DOM.fTag.value   = t.tag   || '';
    DOM.fDue.value   = t.due   || '';
    this._setPri(t.priority);
  },

  _reset() {
    DOM.fTitle.value = DOM.fDesc.value = DOM.fTag.value = DOM.fDue.value = '';
    this._clearErr();
    this._setPri('low');
  },

  _setPri(p) {
    DOM.pills.forEach(x=>{ x.classList.remove('active'); x.setAttribute('aria-pressed','false'); });
    const pill = document.querySelector(`.priority-pill[data-p="${p}"]`);
    if (pill) { pill.classList.add('active'); pill.setAttribute('aria-pressed','true'); }
    State.selPriority = p;
  },

  _clearErr() {
    DOM.fTitle.classList.remove('error'); DOM.titleErr.style.display='none';
    DOM.fDue.classList.remove('error');   DOM.dueErr.style.display='none';
  },

  validate() {
    let ok = true;
    this._clearErr();
    if (!DOM.fTitle.value.trim()) {
      DOM.fTitle.classList.add('error'); DOM.titleErr.style.display='block'; DOM.fTitle.focus(); ok=false;
    }
    if (DOM.fDue.value && !H.isValidDate(DOM.fDue.value)) {
      DOM.fDue.classList.add('error'); DOM.dueErr.style.display='block'; if(ok){DOM.fDue.focus();ok=false;}
    }
    return ok ? { title:DOM.fTitle.value.trim(), desc:DOM.fDesc.value.trim(), tag:DOM.fTag.value.trim(), due:DOM.fDue.value, priority:State.selPriority } : null;
  },

  submit() {
    const data = this.validate();
    if (!data) return;
    const isEdit = State.editingId!==null;
    Actions.save(data);
    this.close();
    Toast.show(isEdit?'Tarefa atualizada ✓':'Tarefa adicionada ✓');
  }
};

/* ══════════════════════════════════════════════════════
   M8 · SORT MENU
══════════════════════════════════════════════════════ */
const SortMenu = {
  open()  { DOM.sortMenu.classList.add('open');    DOM.sortBtn.setAttribute('aria-expanded','true');  DOM.sortMenu.querySelector('.sort-option')?.focus(); },
  close() { DOM.sortMenu.classList.remove('open'); DOM.sortBtn.setAttribute('aria-expanded','false'); },
  toggle(){ this.isOpen()?this.close():this.open(); },
  isOpen(){ return DOM.sortMenu.classList.contains('open'); },

  select(key, persist=true) {
    DOM.sortOptions.forEach(o => o.classList.toggle('active', o.dataset.sort === key));
    DOM.sortBtn.classList.toggle('sorted', key !== 'smart');
    if (persist) Actions.setSort(key);
    this.close();
    // only return focus to sort button when user explicitly interacted (not on boot)
    if (persist) DOM.sortBtn.focus();
  }
};

/* ══════════════════════════════════════════════════════
   M9 · SEARCH DROPDOWN
   Self-contained autocomplete — wired once in Events.init()
   No re-render on every keystroke: only updates its own DOM.
══════════════════════════════════════════════════════ */
const SearchDropdown = {
  MAX:       5,       // max results shown
  activeIdx: -1,      // currently highlighted item (-1 = none)

  /* Build and show results for the current query */
  update(query) {
    const q = query.trim();
    if (!q) { this.close(); return; }

    const lower = q.toLowerCase();
    const matches = State.tasks
      .filter(t =>
        t.title.toLowerCase().includes(lower) ||
        (t.desc || '').toLowerCase().includes(lower) ||
        (t.tag  || '').toLowerCase().includes(lower)
      )
      .slice(0, this.MAX);

    this.activeIdx = -1;
    DOM.searchDropdownList.innerHTML = matches.length
      ? matches.map((t, i) => this._itemHTML(t, i, q)).join('')
      : `<li class="search-dropdown-empty" role="option" aria-disabled="true">Nenhuma tarefa encontrada</li>`;

    DOM.searchDropdown.classList.add('open');
    DOM.searchInput.setAttribute('aria-expanded', 'true');

    /* wire click on each result — one listener per item is fine here
       because we do a full innerHTML replace each call                */
    DOM.searchDropdownList.querySelectorAll('.search-result').forEach(el => {
      el.addEventListener('mousedown', e => {
        e.preventDefault(); // prevent input blur before click fires
        this.select(+el.dataset.id);
      });
    });
  },

  close() {
    DOM.searchDropdown.classList.remove('open');
    DOM.searchInput.setAttribute('aria-expanded', 'false');
    this.activeIdx = -1;
  },

  /* Activate a result by keyboard index */
  setActive(idx) {
    const items = [...DOM.searchDropdownList.querySelectorAll('.search-result')];
    if (!items.length) return;
    // clamp
    this.activeIdx = Math.max(-1, Math.min(idx, items.length - 1));
    items.forEach((el, i) => {
      const active = i === this.activeIdx;
      el.setAttribute('aria-selected', String(active));
      if (active) el.scrollIntoView({ block: 'nearest' });
    });
  },

  /* Jump to and briefly highlight the matching task card in the main list */
  select(id) {
    this.close();
    // update state search to show/highlight card
    const t = State.tasks.find(x => x.id === id);
    if (!t) return;

    // clear search so we can see the task in context
    DOM.searchInput.value = '';
    State.search = '';
    DOM.searchClear.classList.remove('visible');

    // reset filter to show the task (if it's done and filter is 'pending', etc.)
    State.filter = 'all';
    State.priFilter = '';
    DOM.filterTabs.forEach(tab => {
      const a = tab.dataset.filter === 'all';
      tab.classList.toggle('active', a);
      tab.setAttribute('aria-pressed', String(a));
    });
    DOM.pfChips.forEach(c => { c.classList.remove('active'); c.setAttribute('aria-pressed','false'); });

    Render.all();

    // find the card in DOM and focus + pulse it
    requestAnimationFrame(() => {
      const card = document.querySelector(`.task-card[data-id="${id}"]`);
      if (!card) return;
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.focus();
      // brief highlight pulse
      card.style.transition = 'box-shadow .15s, border-color .15s';
      card.style.boxShadow  = `0 0 0 3px var(--accent-glow)`;
      card.style.borderColor = 'var(--accent)';
      setTimeout(() => {
        card.style.boxShadow   = '';
        card.style.borderColor = '';
        setTimeout(() => { card.style.transition = ''; }, 300);
      }, 600);
    });
  },

  _itemHTML(t, i, query) {
    const lower  = query.toLowerCase();
    const safe   = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hilite = str => str
      ? H.esc(str).replace(new RegExp(`(${safe})`, 'gi'), '<mark>$1</mark>')
      : '';

    // decide what meta line to show: tag + due
    const parts = [];
    if (t.tag) parts.push(t.tag);
    if (t.due) parts.push(H.fmtDate(t.due));
    const meta = parts.join(' · ');

    return `<li role="option" aria-selected="false" id="sdr-${t.id}">
      <button
        class="search-result${t.done ? ' sr-done' : ''}"
        data-id="${t.id}"
        tabindex="-1"
        aria-label="${H.esc(t.title)}${t.done ? ', concluída' : ''}"
      >
        <span class="sr-dot" data-p="${t.priority}" aria-hidden="true"></span>
        <span class="sr-body">
          <span class="sr-title">${hilite(t.title)}</span>
          ${meta ? `<span class="sr-meta">${H.esc(meta)}</span>` : ''}
        </span>
      </button>
    </li>`;
  }
};

/* ══════════════════════════════════════════════════════
   M10 · SWIPE-TO-DELETE (touch only)
══════════════════════════════════════════════════════ */
const Swipe = {
  THRESHOLD: 80, // px left-swipe to trigger delete

  attach(card) {
    let startX=0, startY=0, curX=0, swiping=false, locked=false;
    const hint = card.querySelector('.swipe-hint');

    const onStart = e => {
      if (e.touches.length!==1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      curX = 0; swiping = false; locked = false;
      // clear any leftover inline transition from previous gesture
      card.style.transition = '';
    };

    const onMove = e => {
      if (e.touches.length!==1 || locked) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      // if finger is moving more vertically, lock to scroll
      if (!swiping && Math.abs(dy) > Math.abs(dx) + 6) { locked = true; return; }
      if (Math.abs(dx) < 6 && !swiping) return;
      swiping = true;
      e.preventDefault(); // only called after horizontal intent confirmed
      curX = Math.min(0, dx); // left swipe only
      const pct = Math.min(1, Math.abs(curX) / Swipe.THRESHOLD);
      card.style.transform = `translateX(${curX}px)`;
      if (hint) hint.style.opacity = pct;
    };

    const onEnd = () => {
      if (!swiping) return;
      swiping = false;
      if (Math.abs(curX) >= Swipe.THRESHOLD) {
        // confirmed delete: slide out then remove
        card.style.transition = `transform .18s var(--ease)`;
        card.style.transform  = `translateX(-110%)`;
        setTimeout(() => Actions.delete(+card.dataset.id, card), 160);
      } else {
        // snap back
        card.style.transition = `transform var(--dur) var(--ease-spring)`;
        card.style.transform  = '';
        if (hint) hint.style.opacity = '';
        // clean up inline transition after animation ends
        setTimeout(() => { card.style.transition = ''; }, 350);
      }
    };

    card.addEventListener('touchstart',  onStart, { passive: true });
    card.addEventListener('touchmove',   onMove,  { passive: false });
    card.addEventListener('touchend',    onEnd,   { passive: true });
    card.addEventListener('touchcancel', onEnd,   { passive: true });
  }
};

/* ══════════════════════════════════════════════════════
   M10 · DRAG AND DROP (Pointer Events — mouse + touch)
══════════════════════════════════════════════════════ */
const DnD = {
  dragging: null,
  clone:    null,
  offsetY:  0,

  attachAll() {
    DOM.taskListEl.querySelectorAll('.drag-handle').forEach(handle => {
      // reassign each render — onpointerdown replaces cleanly
      handle.onpointerdown = e => this.start(e, handle.closest('.task-card'));
    });
  },

  start(e, card) {
    if (State.sort !== 'manual') {
      Toast.show('Mude a ordenação para "Manual" para reorganizar');
      return;
    }
    e.preventDefault();
    // correct API: setPointerCapture on the element that received the event
    e.target.setPointerCapture(e.pointerId);

    this.dragging = card;
    const rect = card.getBoundingClientRect();
    this.offsetY = e.clientY - rect.top;

    // ghost clone — strip animation so it appears solid immediately
    this.clone = card.cloneNode(true);
    Object.assign(this.clone.style, {
      position:'fixed', left:rect.left+'px', top:rect.top+'px',
      width:rect.width+'px', opacity:'.88', pointerEvents:'none',
      boxShadow:'0 12px 32px rgba(0,0,0,.22)', zIndex:500,
      borderRadius:getComputedStyle(card).borderRadius,
      transition:'none', animation:'none', transform:'none'
    });
    document.body.appendChild(this.clone);
    card.classList.add('dragging');

    document.onpointermove = ev => this.move(ev);
    document.onpointerup   = ev => this.end(ev);
  },

  move(e) {
    if (!this.dragging || !this.clone) return;
    this.clone.style.top = (e.clientY - this.offsetY) + 'px';

    DOM.taskListEl.querySelectorAll('.task-card:not(.dragging)').forEach(c => {
      const r = c.getBoundingClientRect();
      c.classList.toggle('drag-over', e.clientY > r.top && e.clientY < r.bottom);
    });
  },

  end(e) {
    if (!this.dragging) return;
    document.onpointermove = null;
    document.onpointerup   = null;

    let target = null;
    DOM.taskListEl.querySelectorAll('.task-card:not(.dragging)').forEach(c => {
      const r = c.getBoundingClientRect();
      if (e.clientY > r.top && e.clientY < r.bottom) target = c;
      c.classList.remove('drag-over');
    });

    if (target) Actions.reorder(+this.dragging.dataset.id, +target.dataset.id);

    this.dragging.classList.remove('dragging');
    this.clone?.remove();
    this.clone = this.dragging = null;
  }
};

/* ══════════════════════════════════════════════════════
   M11 · TOAST
══════════════════════════════════════════════════════ */
const Toast = {
  _t: null,
  show(msg) {
    DOM.toast.textContent = msg;
    DOM.toast.classList.add('show');
    clearTimeout(this._t);
    this._t = setTimeout(()=>DOM.toast.classList.remove('show'), 2400);
  }
};

/* ══════════════════════════════════════════════════════
   M12 · EVENTS — all listeners wired here
══════════════════════════════════════════════════════ */
const Events = {
  /* delegated card click */
  cardClick(e) {
    const check = e.target.closest('.task-check');
    const edit  = e.target.closest('.task-edit');
    const del   = e.target.closest('.task-delete');
    if (check) { Actions.toggle(+check.dataset.id); return; }
    if (del)   { Actions.delete(+del.dataset.del, del.closest('.task-card')); return; }
    if (edit)  { const t=State.tasks.find(x=>x.id===+edit.dataset.edit); if(t) Modal.open(t); }
  },

  /* keyboard navigation within task cards */
  cardKeydown(e) {
    const card = e.target.closest('.task-card');
    if (!card || e.target.tagName === 'BUTTON') return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      Actions.toggle(+card.dataset.id);
    }
    if (e.key === 'e' || e.key === 'E') {
      const t = State.tasks.find(x => x.id === +card.dataset.id);
      if (t) Modal.open(t);
    }
    // Delete only — Backspace removed (too easy to trigger accidentally)
    if (e.key === 'Delete') Actions.delete(+card.dataset.id, card);
    // navigate between cards with arrow keys
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const cards = [...DOM.taskListEl.querySelectorAll('.task-card')];
      const idx   = cards.indexOf(card);
      const next  = e.key === 'ArrowDown' ? cards[idx + 1] : cards[idx - 1];
      next?.focus();
    }
  },

  init() {
    /* ── modal ── */
    DOM.fabBtn.addEventListener('click',      ()=>Modal.open());
    DOM.cancelBtn.addEventListener('click',   ()=>Modal.close());
    DOM.closeBtnTop.addEventListener('click', ()=>Modal.close());
    DOM.saveBtn.addEventListener('click',     ()=>Modal.submit());
    DOM.backdrop.addEventListener('click', e=>{ if(e.target===DOM.backdrop) Modal.close(); });

    /* clear errors on input */
    DOM.fTitle.addEventListener('input',  ()=>{ DOM.fTitle.classList.remove('error'); DOM.titleErr.style.display='none'; });
    DOM.fDue.addEventListener('change',   ()=>{ DOM.fDue.classList.remove('error');   DOM.dueErr.style.display='none'; });

    /* priority pills in modal */
    DOM.pills.forEach(p=>p.addEventListener('click',()=>{
      DOM.pills.forEach(x=>{ x.classList.remove('active'); x.setAttribute('aria-pressed','false'); });
      p.classList.add('active'); p.setAttribute('aria-pressed','true');
      State.selPriority=p.dataset.p;
    }));

    /* focus trap inside modal */
    DOM.backdrop.addEventListener('keydown', e=>{
      if (e.key!=='Tab') return;
      const els=[...DOM.backdrop.querySelectorAll('button:not([disabled]),input,textarea,[tabindex]:not([tabindex="-1"])')];
      const first=els[0], last=els[els.length-1];
      if (e.shiftKey?document.activeElement===first:document.activeElement===last) {
        e.preventDefault(); (e.shiftKey?last:first).focus();
      }
    });

    /* ── status filter tabs ── */
    DOM.filterTabs.forEach(tab=>tab.addEventListener('click',()=>{
      DOM.filterTabs.forEach(t=>{ t.classList.remove('active'); t.setAttribute('aria-pressed','false'); });
      tab.classList.add('active'); tab.setAttribute('aria-pressed','true');
      Actions.setFilter(tab.dataset.filter);
    }));
    /* restore persisted filter tab */
    DOM.filterTabs.forEach(t=>{
      const a=t.dataset.filter===State.filter;
      t.classList.toggle('active',a); t.setAttribute('aria-pressed',String(a));
    });

    /* ── priority filter chips ── */
    DOM.pfChips.forEach(chip=>chip.addEventListener('click',()=>{
      Actions.setPriFilter(chip.dataset.pf);
      DOM.pfChips.forEach(c=>{
        const a=c.dataset.pf===State.priFilter;
        c.classList.toggle('active',a); c.setAttribute('aria-pressed',String(a));
      });
    }));
    /* restore persisted priority filter */
    DOM.pfChips.forEach(c=>{
      const a=c.dataset.pf===State.priFilter;
      c.classList.toggle('active',a); c.setAttribute('aria-pressed',String(a));
    });

    /* ── sort menu ── */
    DOM.sortBtn.addEventListener('click', e=>{ e.stopPropagation(); SortMenu.toggle(); });
    DOM.sortOptions.forEach(opt=>{
      opt.addEventListener('click',()=>SortMenu.select(opt.dataset.sort));
      opt.classList.toggle('active', opt.dataset.sort===State.sort);
    });
    DOM.sortBtn.classList.toggle('sorted', State.sort!=='smart');

    DOM.sortMenu.addEventListener('keydown', e=>{
      const opts=[...DOM.sortMenu.querySelectorAll('.sort-option')];
      const idx=opts.indexOf(document.activeElement);
      if (e.key==='ArrowDown'){ e.preventDefault(); opts[(idx+1)%opts.length]?.focus(); }
      if (e.key==='ArrowUp')  { e.preventDefault(); opts[(idx-1+opts.length)%opts.length]?.focus(); }
      if (e.key==='Escape')   { SortMenu.close(); DOM.sortBtn.focus(); }
    });

    /* close sort menu on outside click */
    document.addEventListener('click', ()=>SortMenu.close());

    /* ── search ── */
    let searchTimer;
    DOM.searchInput.addEventListener('input', ()=>{
      clearTimeout(searchTimer);
      searchTimer = setTimeout(()=>{
        State.search = DOM.searchInput.value.trim();
        DOM.searchClear.classList.toggle('visible', State.search.length>0);
        Render.all();
      }, 180); // debounce 180ms for performance
    });
    DOM.searchClear.addEventListener('click', ()=>{
      DOM.searchInput.value = '';
      State.search = '';
      DOM.searchClear.classList.remove('visible');
      DOM.searchInput.focus();
      Render.all();
    });

    /* ── delegated card events (stable containers) ── */
    DOM.pendingList.addEventListener('click',   Events.cardClick);
    DOM.doneList.addEventListener('click',      Events.cardClick);
    DOM.pendingList.addEventListener('keydown', Events.cardKeydown);
    DOM.doneList.addEventListener('keydown',    Events.cardKeydown);

    /* ── global keyboard shortcuts ── */
    document.addEventListener('keydown', e=>{
      if (e.key==='Escape') {
        if (SortMenu.isOpen()) { SortMenu.close(); DOM.sortBtn.focus(); return; }
        if (DOM.backdrop.classList.contains('active')) Modal.close();
        return;
      }
      if ((e.metaKey||e.ctrlKey) && e.key==='Enter') { Modal.submit(); return; }
      if (e.key==='n' && !DOM.backdrop.classList.contains('active')) {
        if (['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)) return;
        e.preventDefault(); Modal.open();
      }
      if ((e.metaKey||e.ctrlKey) && e.key==='f') {
        e.preventDefault(); DOM.searchInput.focus();
      }
    });

    /* ── theme toggle ── */
    DOM.themeToggle.addEventListener('click', ()=>{
      const next = document.documentElement.dataset.theme==='dark'?'light':'dark';
      document.documentElement.dataset.theme = next;
      DOM.themeColorMeta.content = next==='dark'?'#111110':'#F5F4F0';
      Store.save('theme', next);
    });
  }
};

/* ══════════════════════════════════════════════════════
   M13 · GREETING
══════════════════════════════════════════════════════ */
(function initGreeting() {
  const now = new Date(), h = now.getHours();
  $('greetingTitle').textContent = h<12?'Bom dia 👋':h<18?'Boa tarde 👋':'Boa noite 👋';
  $('greetingDate').textContent  = now.toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'});
})();

/* ══════════════════════════════════════════════════════
   BOOT
══════════════════════════════════════════════════════ */
(function init() {
  /* restore theme */
  const savedTheme = Store.load('theme', null);
  if (savedTheme) {
    document.documentElement.dataset.theme = savedTheme;
    DOM.themeColorMeta.content = savedTheme==='dark'?'#111110':'#F5F4F0';
  }
  /* restore sort menu active state */
  SortMenu.select(State.sort, false);

  Events.init();
  Render.all();
})();