const STORAGE_KEY = 'quizAttempts_v1';

let allQuestions = [];
let questionByText = new Map();
let store = { attempts: [], seeded: false };
let attempt = null;          // aktualnie otwarte podejście
let activeQuestions = [];    // pytania w kolejności z podejścia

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

// ---------- localStorage ----------

function loadStore() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) store = JSON.parse(raw);
    } catch (e) {
        console.error("nie udało się odczytać zapisanych podejść:", e);
    }
    if (!Array.isArray(store.attempts)) store.attempts = [];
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
        allQuestions.forEach(q => questionByText.set(q.question, q));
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
        answers: {}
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
    skipMissing(1);
    showScreen('quiz-screen');
    showQuestion();
}

// przesuwa current na najbliższe istniejące pytanie w danym kierunku
function skipMissing(dir) {
    while (attempt.current >= 0 && attempt.current < activeQuestions.length && !activeQuestions[attempt.current]) {
        attempt.current += dir;
    }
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
    document.getElementById('prev-btn').disabled = !hasQuestion(idx, -1);
    document.getElementById('next-btn').innerText = hasQuestion(idx, 1) ? 'Następne pytanie' : 'Zakończ';

    // Ręczne odpalenie MathJaxa na kontenerze quizu
    if (window.MathJax && window.MathJax.typesetPromise) {
        MathJax.typesetPromise([document.getElementById('quiz-screen')]).catch((err) => {
            console.error("Błąd renderowania LaTeXa:", err);
        });
    }
}

function hasQuestion(from, dir) {
    for (let i = from + dir; i >= 0 && i < activeQuestions.length; i += dir) {
        if (activeQuestions[i]) return true;
    }
    return false;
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
    document.getElementById('check-btn').style.display = 'none';
}

function nextQuestion() {
    if (!hasQuestion(attempt.current, 1)) {
        showResults();
        return;
    }
    attempt.current++;
    skipMissing(1);
    saveStore();
    showQuestion();
}

function prevQuestion() {
    if (!hasQuestion(attempt.current, -1)) return;
    attempt.current--;
    skipMissing(-1);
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
}

loadQuestions();
