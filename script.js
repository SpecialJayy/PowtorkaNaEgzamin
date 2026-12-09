const STORAGE_KEY = 'quizAttempts_v1';
const BACKUP_KEY = 'quizAttempts_v1_backup';
const STORE_VERSION = 2;     // 1 = bez pola version (przed tematami), 2 = excludedTopics

let allQuestions = [];
let questionByText = new Map();
let store = { attempts: [], seeded: false };
let attempt = null;          // aktualnie otwarte podejście
let activeQuestions = [];    // pytania w kolejności z podejścia
let topicList = [];          // tematy w kolejności pierwszego wystąpienia w jsonie

// Ostateczny czyściciel z
function cleanText(text) {
    if (!text) return text;
    // Wywala wszystko co wygląda jak
    return text.replace(/\]*\]/g, '').trim();
}

function shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
}

// ---------- tematy ----------

// temat z pola topic/TOPIC, a jak go nie ma – z prefiksu "[Zad. 7 – BST] ..."
function getTopic(q) {
    const t = q.topic ?? q.TOPIC;
    if (typeof t === 'string' && t.trim()) return t.trim();
    const m = q.question.match(/^\[([^\]]*)\]/);
    if (m) {
        const name = m[1]
            .replace(/^Zad\.\s*\d+\s*[–-]\s*/, '')
            .replace(/^Zad\.\s*dodatkowe\s*[–-]\s*/, '')
            .trim();
        if (name) return name;
    }
    return 'Inne';
}

function excludedSet() {
    return new Set(attempt.excludedTopics || []);
}

function isAnswered(i) {
    const st = attempt.answers[i] && attempt.answers[i].status;
    return st === 'correct' || st === 'wrong' || st === 'imported';
}

// następne nieodpowiedziane pytanie z zaznaczonych tematów; najpierw dalej w kolejce, potem od początku
function findNext(from) {
    const ex = excludedSet();
    const ok = i => activeQuestions[i] && !ex.has(activeQuestions[i].topicName) && !isAnswered(i);
    for (let i = from + 1; i < activeQuestions.length; i++) if (ok(i)) return i;
    for (let i = 0; i < from; i++) if (ok(i)) return i;
    return -1;
}

// poprzednie pytanie: z zaznaczonego tematu albo już odpowiedziane
function findPrev(from) {
    const ex = excludedSet();
    for (let i = from - 1; i >= 0; i--) {
        const q = activeQuestions[i];
        if (q && (isAnswered(i) || !ex.has(q.topicName))) return i;
    }
    return -1;
}

function renderTopics() {
    const list = document.getElementById('topics-list');
    list.innerHTML = '';
    const ex = excludedSet();
    const counts = new Map(topicList.map(t => [t, { done: 0, total: 0 }]));
    activeQuestions.forEach((q, i) => {
        if (!q) return;
        const c = counts.get(q.topicName);
        c.total++;
        if (isAnswered(i)) c.done++;
    });

    topicList.forEach(t => {
        const c = counts.get(t);
        if (!c.total) return;
        const label = document.createElement('label');
        label.className = 'topic-option';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !ex.has(t);
        input.onchange = () => toggleTopic(t, input.checked);
        const name = document.createElement('span');
        name.className = 'topic-name';
        name.innerText = t;
        const count = document.createElement('span');
        count.className = 'topic-count';
        count.innerText = `${c.done}/${c.total}`;
        label.append(input, name, count);
        list.appendChild(label);
    });

    const hint = document.getElementById('topics-hint');
    if (topicList.every(t => ex.has(t) || !counts.get(t).total)) hint.innerText = 'Zaznacz przynajmniej jeden temat.';
    else if (findNext(attempt.current) === -1) hint.innerText = 'Wszystkie pytania z zaznaczonych tematów są już odpowiedziane.';
    else hint.innerText = '';
}

function toggleTopic(t, on) {
    const ex = excludedSet();
    if (on) ex.delete(t); else ex.add(t);
    attempt.excludedTopics = [...ex];
    saveStore();
    renderTopics();
    updateNav();
}

function setAllTopics(on) {
    attempt.excludedTopics = on ? [] : [...topicList];
    saveStore();
    renderTopics();
    updateNav();
}

// ---------- localStorage ----------

function loadStore() {
    let raw = null;
    try {
        raw = localStorage.getItem(STORAGE_KEY);
        if (raw) store = JSON.parse(raw);
    } catch (e) {
        console.error("nie udało się odczytać zapisanych podejść:", e);
        backupRaw(raw);   // uszkodzone dane – zachowaj surową kopię zanim cokolwiek je nadpisze
        store = { attempts: [], seeded: false };
    }
    if (!store || typeof store !== 'object' || Array.isArray(store)) store = { attempts: [], seeded: false };

    const oldVersion = Number.isInteger(store.version) ? store.version : 1;
    if (raw && oldVersion < STORE_VERSION) backupRaw(raw);
    const changed = migrateStore();
    if (changed && raw) saveStore();   // nadpisz zapis nowym formatem (postęp bez zmian)
}

// kopia zapasowa robiona tylko raz – późniejsze migracje jej nie nadpisują
function backupRaw(raw) {
    if (!raw) return;
    try {
        if (!localStorage.getItem(BACKUP_KEY)) localStorage.setItem(BACKUP_KEY, raw);
    } catch (e) {
        console.error("nie udało się zrobić kopii zapasowej:", e);
    }
}

// doprowadza zapis (również ze starszych wersji) do aktualnego formatu; zwraca true gdy coś zmieniono
// postęp (order, current, answers, imported) nie jest usuwany – co najwyżej uzupełniany
function migrateStore() {
    const before = JSON.stringify(store);
    const now = Date.now();

    if (!Array.isArray(store.attempts)) store.attempts = [];
    store.seeded = store.seeded === true;

    // podejście bez listy pytań nie da się otworzyć – tylko takie są pomijane (są w kopii zapasowej)
    store.attempts = store.attempts.filter(a => a && typeof a === 'object' && Array.isArray(a.order));

    const ids = new Set();
    store.attempts.forEach(a => {
        a.order = a.order.filter(t => typeof t === 'string');
        // pytania dodane do jsona po utworzeniu podejścia trafiają na koniec – indeksy odpowiedzi zostają stałe
        const inOrder = new Set(a.order);
        const added = allQuestions.map(q => q.question).filter(t => !inOrder.has(t));
        if (added.length) a.order.push(...shuffle(added));

        if (typeof a.id !== 'string' || !a.id || ids.has(a.id)) a.id = makeId();
        ids.add(a.id);
        if (typeof a.name !== 'string' || !a.name.trim()) a.name = 'Podejście';
        if (typeof a.createdAt !== 'number') a.createdAt = typeof a.updatedAt === 'number' ? a.updatedAt : now;
        if (typeof a.updatedAt !== 'number') a.updatedAt = a.createdAt;
        if (!Number.isInteger(a.current) || a.current < 0) a.current = 0;

        if (Array.isArray(a.answers)) a.answers = Object.assign({}, a.answers);
        if (!a.answers || typeof a.answers !== 'object') a.answers = {};

        if (a.imported !== undefined &&
            !(a.imported && typeof a.imported.correct === 'number' && typeof a.imported.wrong === 'number')) {
            delete a.imported;
        }

        // nowe w wersji 2: tematy wyłączone z losowania (domyślnie wszystkie włączone)
        if (!Array.isArray(a.excludedTopics)) a.excludedTopics = [];
        a.excludedTopics = [...new Set(a.excludedTopics.filter(t => typeof t === 'string'))];
    });

    store.version = STORE_VERSION;
    return JSON.stringify(store) !== before;
}

function saveStore() {
    if (attempt) attempt.updatedAt = Date.now();
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (e) {
        console.error("nie udało się zapisać postępu:", e);
    }
}

function makeId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Domyślne podejście z postępem sprzed aktualizacji (tworzone tylko raz)
async function seedDefaultAttempt() {
    if (store.seeded) return;
    try {
        const response = await fetch('defaultAttempt.json?v=' + new Date().getTime());
        const seed = await response.json();
        const answers = {};
        for (let i = 0; i < seed.answeredCount; i++) answers[i] = { status: 'imported' };
        store.attempts.unshift({
            id: makeId(),
            name: seed.name,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            order: seed.order,
            current: seed.current,
            answers: answers,
            excludedTopics: [],
            imported: { correct: seed.importedCorrect, wrong: seed.answeredCount - seed.importedCorrect }
        });
        store.seeded = true;
        saveStore();
    } catch (e) {
        console.error("nie udało się wczytać domyślnego podejścia:", e);
    }
}

// ---------- start ----------

// ładuje dane z jsona
async function loadQuestions() {
    try {
        // Dodany dummy parametr żeby ominąć cache przy fetchowaniu podczas devu
        const response = await fetch('questionsAndAnswers.json?v=' + new Date().getTime());
        allQuestions = await response.json();
        allQuestions.forEach(q => {
            q.topicName = getTopic(q);
            questionByText.set(q.question, q);
            if (!topicList.includes(q.topicName)) topicList.push(q.topicName);
        });
        loadStore();
        await seedDefaultAttempt();
        document.getElementById('start-btn').disabled = false;
        document.getElementById('start-btn').innerText = "Rozpocznij nowe podejście";
        renderMenu();
    } catch (error) {
        console.error("błąd ładowania pytań majster:", error);
    }
}

// ---------- statystyki ----------

function getStats(a) {
    let correct = 0, wrong = 0, answered = 0;
    const total = a.order.filter(t => questionByText.has(t)).length;
    a.order.forEach((text, i) => {
        if (!questionByText.has(text)) return;
        const st = a.answers[i] && a.answers[i].status;
        if (st === 'correct') { correct++; answered++; }
        else if (st === 'wrong') { wrong++; answered++; }
        else if (st === 'imported') { answered++; }
    });
    if (a.imported) {
        correct += a.imported.correct;
        wrong += a.imported.wrong;
    }
    return { correct, wrong, unanswered: total - answered, total };
}

function statsHtml(s) {
    return `<span class="stat stat-correct" title="Poprawne">${s.correct}</span>` +
        `<span class="stat stat-wrong" title="Błędne">${s.wrong}</span>` +
        `<span class="stat stat-left" title="Bez odpowiedzi">${s.unanswered}</span>`;
}

// ---------- menu ----------

function showScreen(id) {
    ['start-screen', 'quiz-screen', 'result-screen'].forEach(s => {
        document.getElementById(s).style.display = s === id ? 'block' : 'none';
    });
    document.getElementById('topics-panel').style.display = id === 'quiz-screen' ? 'block' : 'none';
}

function showMenu() {
    attempt = null;
    renderMenu();
    showScreen('start-screen');
}

function formatDate(ts) {
    return new Date(ts).toLocaleString('pl-PL', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
}

function renderMenu() {
    const list = document.getElementById('attempts-list');
    list.innerHTML = '';
    const sorted = [...store.attempts].sort((a, b) => b.updatedAt - a.updatedAt);
    document.getElementById('attempts-header').style.display = sorted.length ? 'block' : 'none';

    sorted.forEach(a => {
        const s = getStats(a);
        const item = document.createElement('div');
        item.className = 'attempt-item';

        const info = document.createElement('div');
        info.className = 'attempt-info';
        const name = document.createElement('div');
        name.className = 'attempt-name';
        name.innerText = a.name;
        const meta = document.createElement('div');
        meta.className = 'attempt-meta';
        meta.innerText = `Ostatnio: ${formatDate(a.updatedAt)} · pytanie ${Math.min(a.current + 1, s.total)} / ${s.total}`;
        const stats = document.createElement('div');
        stats.className = 'stats stats-left-aligned';
        stats.innerHTML = statsHtml(s);
        info.append(name, meta, stats);

        const actions = document.createElement('div');
        actions.className = 'attempt-actions';
        const cont = document.createElement('button');
        cont.className = 'small-btn';
        cont.innerText = 'Kontynuuj';
        cont.onclick = () => openAttempt(a.id);
        const del = document.createElement('button');
        del.className = 'small-btn danger-btn';
        del.innerText = 'Usuń';
        del.onclick = () => deleteAttempt(a.id);
        actions.append(cont, del);

        item.append(info, actions);
        list.appendChild(item);
    });
}

function newAttempt() {
    const a = {
        id: makeId(),
        name: `Podejście ${formatDate(Date.now())}`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        order: shuffle(allQuestions.map(q => q.question)),
        current: 0,
        answers: {},
        excludedTopics: []
    };
    store.attempts.push(a);
    saveStore();
    openAttempt(a.id);
}

function deleteAttempt(id) {
    const a = store.attempts.find(x => x.id === id);
    if (!a) return;
    if (!confirm(`Usunąć podejście „${a.name}”? Tego nie da się cofnąć.`)) return;
    store.attempts = store.attempts.filter(x => x.id !== id);
    saveStore();
    renderMenu();
}

function openAttempt(id) {
    attempt = store.attempts.find(x => x.id === id);
    if (!attempt) return;
    // pytania usunięte z jsona są pomijane, indeksy w answers zostają stałe
    activeQuestions = attempt.order.map(t => questionByText.get(t) || null);
    if (attempt.current >= activeQuestions.length) attempt.current = activeQuestions.length - 1;
    if (attempt.current < 0) attempt.current = 0;
    if (!Array.isArray(attempt.excludedTopics)) attempt.excludedTopics = [];
    if (!activeQuestions[attempt.current]) {
        // bieżące pytanie usunięte z jsona – idź do najbliższego istniejącego
        let i = findNext(attempt.current);
        if (i === -1) i = activeQuestions.findIndex(q => q);
        if (i === -1) return;
        attempt.current = i;
    }
    showScreen('quiz-screen');
    showQuestion();
}

function backToQuiz() {
    if (!attempt) return showMenu();
    showScreen('quiz-screen');
    showQuestion();
}

// ---------- quiz ----------

function visibleIndex(i) {
    let n = 0;
    for (let k = 0; k <= i; k++) if (activeQuestions[k]) n++;
    return n;
}

function updateStats() {
    const s = getStats(attempt);
    document.getElementById('stats').innerHTML = statsHtml(s);
    document.getElementById('counter').innerText = `Pytanie ${visibleIndex(attempt.current)} / ${s.total}`;
}

function showQuestion() {
    const idx = attempt.current;
    const q = activeQuestions[idx];
    let state = attempt.answers[idx];

    updateStats();

    // Czyszczenie treści pytania z cite
    document.getElementById('question-topic').innerText = q.topicName;
    document.getElementById('question-text').innerText = cleanText(q.question);

    const imgEl = document.getElementById('question-image');
    if (q.image) {
        imgEl.src = q.image;
        imgEl.style.display = 'block';
    } else {
        imgEl.style.display = 'none';
    }

    // kolejność odpowiedzi losowana raz i zapamiętywana
    const byText = new Map(q.answers.map(a => [a.text, a]));
    let order = state && state.order && state.order.every(t => byText.has(t)) && state.order.length === q.answers.length
        ? state.order
        : shuffle(q.answers.map(a => a.text));
    if (!state) state = {};
    if (state.order !== order) {
        state.order = order;
        attempt.answers[idx] = state;
        saveStore();
    }

    const answered = state.status === 'correct' || state.status === 'wrong' || state.status === 'imported';
    const selected = new Set(state.selected || []);

    const answersDiv = document.getElementById('answers');
    answersDiv.innerHTML = '';

    order.forEach((text) => {
        const ans = byText.get(text);
        const label = document.createElement('label');
        label.className = 'answer-option';

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.dataset.correct = ans.correct;
        input.dataset.text = ans.text;

        if (answered) {
            input.disabled = true;
            input.checked = selected.has(ans.text);
            if (ans.correct) label.classList.add('correct');
            else if (input.checked) label.classList.add('wrong');
        }

        label.appendChild(input);

        // Czyszczenie treści odpowiedzi z cite
        const span = document.createElement('span');
        span.innerText = cleanText(ans.text);
        label.appendChild(span);

        answersDiv.appendChild(label);
    });

    document.getElementById('imported-note').style.display = state.status === 'imported' ? 'block' : 'none';
    document.getElementById('check-btn').style.display = answered ? 'none' : 'block';
    updateNav();
    renderTopics();

    // Ręczne odpalenie MathJaxa na kontenerze quizu
    if (window.MathJax && window.MathJax.typesetPromise) {
        MathJax.typesetPromise([document.getElementById('quiz-screen')]).catch((err) => {
            console.error("Błąd renderowania LaTeXa:", err);
        });
    }
}

function updateNav() {
    document.getElementById('prev-btn').disabled = findPrev(attempt.current) === -1;
    document.getElementById('next-btn').innerText = findNext(attempt.current) !== -1 ? 'Następne pytanie' : 'Zakończ';
}

function checkAnswer() {
    const options = document.querySelectorAll('.answer-option');
    let allCorrect = true;
    const selected = [];

    options.forEach(opt => {
        const input = opt.querySelector('input');
        const isCorrect = input.dataset.correct === 'true';
        const isChecked = input.checked;

        input.disabled = true;
        if (isChecked) selected.push(input.dataset.text);

        if (isCorrect) {
            opt.classList.add('correct');
            if (!isChecked) allCorrect = false;
        } else {
            if (isChecked) {
                opt.classList.add('wrong');
                allCorrect = false;
            }
        }
    });

    const state = attempt.answers[attempt.current] || {};
    state.status = allCorrect ? 'correct' : 'wrong';
    state.selected = selected;
    attempt.answers[attempt.current] = state;
    saveStore();

    updateStats();
    updateNav();
    renderTopics();
    document.getElementById('check-btn').style.display = 'none';
}

function nextQuestion() {
    const i = findNext(attempt.current);
    if (i === -1) {
        showResults();
        return;
    }
    attempt.current = i;
    saveStore();
    showQuestion();
}

function prevQuestion() {
    const i = findPrev(attempt.current);
    if (i === -1) return;
    attempt.current = i;
    saveStore();
    showQuestion();
}

function showResults() {
    const s = getStats(attempt);
    showScreen('result-screen');
    document.getElementById('result-stats').innerHTML = statsHtml(s);
    let text = `Zaliczyłeś ${s.correct} z ${s.total} pytań bezbłędnie.`;
    if (s.unanswered > 0) text += ` Bez odpowiedzi: ${s.unanswered} – możesz wrócić do tego podejścia z menu.`;
    document.getElementById('score').innerText = text;
    document.getElementById('back-to-quiz-btn').style.display = s.unanswered > 0 ? 'block' : 'none';
}

loadQuestions();
