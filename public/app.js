
"use strict";

const $ = id => document.getElementById(id);

let latestPrediction = null;

const STORAGE_KEY = "fotp_predictions_v1";

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveHistory(history) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(history));
}

function switchTab(tabName) {
  document.querySelectorAll(".panel").forEach(panel => {
    panel.classList.toggle("active", panel.id === tabName);
  });

  document.querySelectorAll(".tab").forEach(tab => {
    tab.classList.toggle("active", tab.dataset.tab === tabName);
  });
}

document.querySelectorAll(".tab").forEach(button => {
  button.addEventListener("click", () => switchTab(button.dataset.tab));
});

document.querySelectorAll("[data-go]").forEach(button => {
  button.addEventListener("click", () => switchTab(button.dataset.go));
});

function poisson(lambda, goals) {
  let result = Math.exp(-lambda);

  for (let i = 1; i <= goals; i++) {
    result *= lambda / i;
  }

  return result;
}

function calculateProbabilities(homeLambda, awayLambda) {
  const maxGoals = 10;
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let over25 = 0;
  let btts = 0;
  let total = 0;
  const scores = [];

  for (let h = 0; h <= maxGoals; h++) {
    for (let a = 0; a <= maxGoals; a++) {
      const probability =
        poisson(homeLambda, h) *
        poisson(awayLambda, a);

      total += probability;

      if (h > a) homeWin += probability;
      else if (h === a) draw += probability;
      else awayWin += probability;

      if (h + a >= 3) over25 += probability;
      if (h > 0 && a > 0) btts += probability;

      scores.push({
        score: `${h}-${a}`,
        probability
      });
    }
  }

  scores.sort((a, b) => b.probability - a.probability);

  return {
    homeWin: homeWin / total,
    draw: draw / total,
    awayWin: awayWin / total,
    over25: over25 / total,
    under25: 1 - over25 / total,
    btts: btts / total,
    scores: scores.slice(0, 5)
  };
}

function percentage(value) {
  return (value * 100).toFixed(1) + "%";
}

function calculatePrediction() {
  const home = $("homeTeam").value.trim();
  const away = $("awayTeam").value.trim();

  const hs = Number($("homeScored").value);
  const hc = Number($("homeConceded").value);
  const as = Number($("awayScored").value);
  const ac = Number($("awayConceded").value);

  if (!home || !away || home.toLowerCase() === away.toLowerCase()) {
    alert("Enter two different team names.");
    return;
  }

  const values = [hs, hc, as, ac];

  if (values.some(value =>
    !Number.isFinite(value) || value < 0 || value > 10
  )) {
    alert("Enter valid statistics between 0 and 10.");
    return;
  }

  // Illustrative starting model:
  // Uses supplied scoring and conceding averages.
  // These are not automatically retrieved league statistics.
  const homeLambda = Math.max(0.05, (hs + ac) / 2);
  const awayLambda = Math.max(0.05, (as + hc) / 2);

  const result = calculateProbabilities(homeLambda, awayLambda);

  const doubleChanceHome = result.homeWin + result.draw;
  const doubleChanceAway = result.awayWin + result.draw;

  latestPrediction = {
    id: Date.now(),
    home,
    away,
    homeLambda,
    awayLambda,
    result,
    createdAt: new Date().toISOString()
  };

  $("predictionResult").innerHTML = `
    <div class="result-box">
      <h3>${escapeHTML(home)} vs ${escapeHTML(away)}</h3>
      <p class="muted">Expected goals: ${homeLambda.toFixed(2)} - ${awayLambda.toFixed(2)}</p>

      <h3>1X2 probabilities</h3>
      ${resultLine("Home win", percentage(result.homeWin))}
      ${resultLine("Draw", percentage(result.draw))}
      ${resultLine("Away win", percentage(result.awayWin))}

      <h3>Double chance</h3>
      ${resultLine("1X", percentage(doubleChanceHome))}
      ${resultLine("X2", percentage(doubleChanceAway))}
      ${resultLine("12", percentage(result.homeWin + result.awayWin))}

      <h3>Goals markets</h3>
      ${resultLine("Over 2.5", percentage(result.over25))}
      ${resultLine("Under 2.5", percentage(result.under25))}
      ${resultLine("BTTS Yes", percentage(result.btts))}
      ${resultLine("BTTS No", percentage(1 - result.btts))}

      <h3>Most likely scorelines</h3>
      ${result.scores.map(item =>
        resultLine(item.score, percentage(item.probability))
      ).join("")}

      <p class="muted">Model output is an estimate, not a guarantee. Inputs are manually supplied and have not been independently verified.</p>

      <button class="primary-button wide-button" id="savePrediction">
        Save prediction
      </button>
    </div>
  `;

  $("savePrediction").addEventListener("click", savePrediction);
}

function resultLine(label, value) {
  return `
    <div class="result-line">
      <span>${escapeHTML(label)}</span>
      <strong>${escapeHTML(value)}</strong>
    </div>
  `;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function savePrediction() {
  if (!latestPrediction) return;

  const history = getHistory();

  history.unshift({
    ...latestPrediction,
    actualHome: null,
    actualAway: null
  });

  saveHistory(history);
  latestPrediction = null;

  renderTracker();
  alert("Prediction saved successfully.");
}

function renderTracker() {
  const history = getHistory();
  const container = $("trackerList");

  $("trackedCount").textContent = history.length;

  const settled = history.filter(item =>
    Number.isInteger(item.actualHome) &&
    Number.isInteger(item.actualAway)
  );

  const correct = settled.filter(item => {
    const predicted = item.result;
    const actual =
      item.actualHome > item.actualAway ? "home" :
      item.actualHome < item.actualAway ? "away" : "draw";

    const prediction = predicted.homeWin >= predicted.draw &&
      predicted.homeWin >= predicted.awayWin ? "home" :
      predicted.draw >= predicted.awayWin ? "draw" : "away";

    return actual === prediction;
  }).length;

  $("accuracy").textContent = settled.length
    ? percentage(correct / settled.length)
    : "—";

  if (!history.length) {
    container.innerHTML = '<p class="muted">No predictions saved yet.</p>';
    return;
  }

  container.innerHTML = history.map(item => {
    const settled = Number.isInteger(item.actualHome) &&
      Number.isInteger(item.actualAway);

    return `
      <article class="tracker-card">
        <strong>${escapeHTML(item.home)} vs ${escapeHTML(item.away)}</strong>
        <p>Created: ${escapeHTML(new Date(item.createdAt).toLocaleString())}</p>
        <p>Expected goals: ${item.homeLambda.toFixed(2)} - ${item.awayLambda.toFixed(2)}</p>
        <p>Most likely outcome: ${getPredictedOutcome(item.result)}</p>

        ${
          settled
          ? `<p>Final score: ${item.actualHome} - ${item.actualAway}</p>`
          : `
            <div class="form-grid">
              <div>
                <label>Actual home goals</label>
                <input type="number" min="0" step="1" id="actualHome${item.id}">
              </div>
              <div>
                <label>Actual away goals</label>
                <input type="number" min="0" step="1" id="actualAway${item.id}">
              </div>
            </div>
            <button class="primary-button wide-button" onclick="settlePrediction(${item.id})">
              Record final score
            </button>
          `
        }

        <button class="secondary-button wide-button" onclick="deletePrediction(${item.id})">
          Delete prediction
        </button>
      </article>
    `;
  }).join("");
}

function getPredictedOutcome(result) {
  if (result.homeWin >= result.draw && result.homeWin >= result.awayWin) {
    return "Home win";
  }

  if (result.draw >= result.awayWin) return "Draw";

  return "Away win";
}

function settlePrediction(id) {
  const homeInput = $("actualHome" + id);
  const awayInput = $("actualAway" + id);

  if (!homeInput || !awayInput ||
      homeInput.value === "" || awayInput.value === "") {
    alert("Enter both final scores.");
    return;
  }

  const home = Number(homeInput.value);
  const away = Number(awayInput.value);

  if (!Number.isInteger(home) || !Number.isInteger(away) ||
      home < 0 || away < 0) {
    alert("Enter valid whole-number scores.");
    return;
  }

  const history = getHistory();
  const item = history.find(entry => entry.id === id);

  if (!item) return;

  item.actualHome = home;
  item.actualAway = away;

  saveHistory(history);
  renderTracker();
}

function deletePrediction(id) {
  if (!confirm("Delete this prediction?")) return;

  saveHistory(getHistory().filter(item => item.id !== id));
  renderTracker();
}

async function loadFixtures() {
  const date = $("fixtureDate").value;

  if (!date) {
    $("fixtureMessage").textContent = "Choose a date first.";
    return;
  }

  $("fixtureMessage").textContent = "Loading fixtures...";
  $("fixtureList").innerHTML = "";

  try {
    const response = await fetch(
      `/api/fixtures?date=${encodeURIComponent(date)}`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Unable to load fixtures.");
    }

    const fixtures = data.fixtures || [];

    $("fixtureCount").textContent = fixtures.length;
    $("fixtureMessage").textContent =
      fixtures.length ? `${fixtures.length} fixtures found.` : "No fixtures returned for this date.";

    $("fixtureList").innerHTML = fixtures.map(match => `
      <article class="fixture-card">
        <p>${escapeHTML(match.league)} · ${escapeHTML(match.country)}</p>
        <strong>${escapeHTML(match.home)} vs ${escapeHTML(match.away)}</strong>
        <p>${escapeHTML(new Date(match.date).toLocaleString())}</p>
        <p>Status: ${escapeHTML(match.status)}</p>
        <button class="secondary-button" onclick="useFixture('${escapeHTML(match.home)}','${escapeHTML(match.away)}')">
          Analyse match
        </button>
      </article>
    `).join("");

  } catch (error) {
    $("fixtureMessage").textContent = error.message;
  }
}

function useFixture(home, away) {
  $("homeTeam").value = home;
  $("awayTeam").value = away;
  switchTab("analysis");
}

async function checkStatus() {
  try {
    const response = await fetch("/api/status");
    const data = await response.json();

    $("systemStatus").textContent = data.status === "online"
      ? "FOTP backend is online."
      : "Backend status unavailable.";

    $("providerStatus").textContent = data.providerConfigured
      ? "Football data provider key detected."
      : "Football data provider key has not been configured.";
  } catch {
    $("systemStatus").textContent = "Unable to contact FOTP backend.";
    $("providerStatus").textContent = "Backend connection unavailable.";
  }
}

function exportHistory() {
  const history = getHistory();
  const blob = new Blob(
    [JSON.stringify(history, null, 2)],
    { type: "application/json" }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "fotp-prediction-history.json";
  link.click();

  URL.revokeObjectURL(url);
}

$("calculate").addEventListener("click", calculatePrediction);
$("loadFixtures").addEventListener("click", loadFixtures);
$("todayButton").addEventListener("click", () => {
  $("fixtureDate").value = new Date().toISOString().slice(0, 10);
  switchTab("fixtures");
  loadFixtures();
});
$("exportData").addEventListener("click", exportHistory);

$("fixtureDate").value = new Date().toISOString().slice(0, 10);

renderTracker();
checkStatus();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
