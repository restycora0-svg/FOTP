
"use strict";

/* =========================================================
   FOTP — FOOTBALL PREDICTION APPLICATION
   Research: API-Football
   Prediction: Poisson + Dixon-Coles low-score adjustment
   Bookmaker odds are never used by this application.
========================================================= */

const $ = id => document.getElementById(id);

const STORAGE_KEY = "fotp_predictions_v2";
const DIXON_COLES_RHO = -0.06;

let latestPrediction = null;
let activeResearch = null;
let loadedFixtures = [];

const number = value =>
  Number.isFinite(Number(value)) ? Number(value) : null;

const escapeHTML = value =>
  String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);

function localDate() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function percentage(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function average(values) {
  const valid = values.filter(value =>
    Number.isFinite(value)
  );

  if (!valid.length) return null;

  return valid.reduce((sum, value) => sum + value, 0) /
    valid.length;
}

function getHistory() {
  try {
    const data = JSON.parse(
      localStorage.getItem(STORAGE_KEY) || "[]"
    );

    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function saveHistory(history) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(history)
  );
}

/* =========================================================
   NAVIGATION
========================================================= */

function switchTab(tabName) {
  document.querySelectorAll(".panel").forEach(panel => {
    panel.classList.toggle(
      "active",
      panel.id === tabName
    );
  });

  document.querySelectorAll(".tab").forEach(tab => {
    tab.classList.toggle(
      "active",
      tab.dataset.tab === tabName
    );
  });
}

document.querySelectorAll(".tab").forEach(button => {
  button.addEventListener("click", () => {
    switchTab(button.dataset.tab);
  });
});

document.querySelectorAll("[data-go]").forEach(button => {
  button.addEventListener("click", () => {
    switchTab(button.dataset.go);
  });
});

/* =========================================================
   DIXON-COLES + POISSON MODEL
========================================================= */

function poisson(lambda, goals) {
  let result = Math.exp(-lambda);

  for (let i = 1; i <= goals; i++) {
    result *= lambda / i;
  }

  return result;
}

function calculateModel(homeLambda, awayLambda) {
  const maxGoals = 10;
  const rho = DIXON_COLES_RHO;

  let grid = [];
  let total = 0;

  for (let homeGoals = 0; homeGoals <= maxGoals; homeGoals++) {
    for (let awayGoals = 0; awayGoals <= maxGoals; awayGoals++) {
      let probability =
        poisson(homeLambda, homeGoals) *
        poisson(awayLambda, awayGoals);

      // Dixon-Coles correction for low-scoring outcomes.
      let correction = 1;

      if (homeGoals === 0 && awayGoals === 0) {
        correction =
          1 - homeLambda * awayLambda * rho;
      } else if (homeGoals === 0 && awayGoals === 1) {
        correction = 1 + homeLambda * rho;
      } else if (homeGoals === 1 && awayGoals === 0) {
        correction = 1 + awayLambda * rho;
      } else if (homeGoals === 1 && awayGoals === 1) {
        correction = 1 - rho;
      }

      probability *= Math.max(0, correction);

      grid.push({
        homeGoals,
        awayGoals,
        score: `${homeGoals}-${awayGoals}`,
        probability
      });

      total += probability;
    }
  }

  if (total <= 0) {
    throw new Error("The prediction model could not calculate probabilities.");
  }

  // Normalize probabilities after the low-score correction.
  grid = grid.map(item => ({
    ...item,
    probability: item.probability / total
  }));

  const homeWin = grid
    .filter(item => item.homeGoals > item.awayGoals)
    .reduce((sum, item) => sum + item.probability, 0);

  const draw = grid
    .filter(item => item.homeGoals === item.awayGoals)
    .reduce((sum, item) => sum + item.probability, 0);

  const awayWin = grid
    .filter(item => item.homeGoals < item.awayGoals)
    .reduce((sum, item) => sum + item.probability, 0);

  function overGoals(line) {
    return grid
      .filter(item =>
        item.homeGoals + item.awayGoals > line
      )
      .reduce((sum, item) => sum + item.probability, 0);
  }

  const bttsYes = grid
    .filter(item =>
      item.homeGoals > 0 && item.awayGoals > 0
    )
    .reduce((sum, item) => sum + item.probability, 0);

  const scores = [...grid]
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 5);

  return {
    homeWin,
    draw,
    awayWin,

    doubleChance1X: homeWin + draw,
    doubleChanceX2: draw + awayWin,
    doubleChance12: homeWin + awayWin,

    over15: overGoals(1),
    under15: 1 - overGoals(1),

    over25: overGoals(2),
    under25: 1 - overGoals(2),

    over35: overGoals(3),
    under35: 1 - overGoals(3),

    bttsYes,
    bttsNo: 1 - bttsYes,

    scores,
    grid
  };
}

/* =========================================================
   FIXTURES
========================================================= */

async function loadFixtures() {
  const date = $("fixtureDate").value;

  if (!date) {
    $("fixtureMessage").textContent =
      "Choose a date first.";
    return;
  }

  $("fixtureMessage").textContent =
    "Retrieving fixtures...";

  $("fixtureList").innerHTML = "";

  try {
    const response = await fetch(
      `/api/fixtures?date=${encodeURIComponent(date)}`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error || "Unable to retrieve fixtures."
      );
    }

    loadedFixtures = data.fixtures || [];

    $("fixtureCount").textContent =
      loadedFixtures.length;

    if (!loadedFixtures.length) {
      $("fixtureMessage").textContent =
        "No fixtures were returned for this date.";
      return;
    }

    $("fixtureMessage").textContent =
      `${loadedFixtures.length} fixtures found.`;

    $("fixtureList").innerHTML =
      loadedFixtures.map((match, index) => `
        <article class="fixture-card">
          <p>
            ${escapeHTML(match.league)}
            · ${escapeHTML(match.country)}
          </p>

          <strong>
            ${escapeHTML(match.home)}
            vs
            ${escapeHTML(match.away)}
          </strong>

          <p>
            ${escapeHTML(
              new Date(match.date).toLocaleString()
            )}
          </p>

          <p>Status: ${escapeHTML(match.status)}</p>

          <button
            class="primary-button"
            data-research-index="${index}">
            Research and analyse
          </button>
        </article>
      `).join("");

  } catch (error) {
    $("fixtureMessage").textContent = error.message;
  }
}

$("fixtureList").addEventListener("click", event => {
  const button = event.target.closest(
    "[data-research-index]"
  );

  if (!button) return;

  const index = Number(button.dataset.researchIndex);
  const fixture = loadedFixtures[index];

  if (fixture) researchFixture(fixture);
});

$("loadFixtures").addEventListener(
  "click",
  loadFixtures
);

$("todayButton").addEventListener("click", () => {
  $("fixtureDate").value = localDate();
  switchTab("fixtures");
  loadFixtures();
});

/* =========================================================
   RESEARCH DISPLAY
========================================================= */

function ensureResearchPanel() {
  let panel = $("researchResult");

  if (!panel) {
    panel = document.createElement("div");
    panel.id = "researchResult";
    panel.className = "result-area";

    const predictionArea = $("predictionResult");

    predictionArea.parentNode.insertBefore(
      panel,
      predictionArea
    );
  }

  return panel;
}

function renderRecentMatches(matches) {
  if (!matches || !matches.length) {
    return `<p class="muted">No recent match records returned.</p>`;
  }

  return matches.map(match => `
    <div class="result-line">
      <span>
        ${escapeHTML(
          new Date(match.date).toLocaleDateString()
        )}
        · ${escapeHTML(match.opponent)}
        · ${escapeHTML(match.venue)}
      </span>

      <strong>
        ${match.scored}-${match.conceded}
        (${escapeHTML(match.result)})
      </strong>
    </div>
  `).join("");
}

function renderTeamResearch(team, stats) {
  const homeStats = stats.home || {};
  const awayStats = stats.away || {};

  return `
    <div class="tracker-card">
      <h3>${escapeHTML(team.name)}</h3>

      <p>
        Recent form:
        <strong>${escapeHTML(stats.form || "Unavailable")}</strong>
      </p>

      <p>
        Last five:
        ${escapeHTML(stats.lastFiveForm || "Unavailable")}
      </p>

      <p>
        Record:
        ${stats.wins} wins ·
        ${stats.draws} draws ·
        ${stats.losses} losses
      </p>

      <p>
        Points:
        ${stats.points ?? "Unavailable"}
      </p>

      <p>
        Average goals scored:
        ${stats.averageScored === null
          ? "Unavailable"
          : stats.averageScored.toFixed(2)}
      </p>

      <p>
        Average goals conceded:
        ${stats.averageConceded === null
          ? "Unavailable"
          : stats.averageConceded.toFixed(2)}
      </p>

      <h4>Home performance</h4>

      <p>
        Matches: ${homeStats.matches ?? 0}
        · Scored:
        ${homeStats.scored === null
          ? "Unavailable"
          : Number(homeStats.scored).toFixed(2)}
        · Conceded:
        ${homeStats.conceded === null
          ? "Unavailable"
          : Number(homeStats.conceded).toFixed(2)}
      </p>

      <h4>Away performance</h4>

      <p>
        Matches: ${awayStats.matches ?? 0}
        · Scored:
        ${awayStats.scored === null
          ? "Unavailable"
          : Number(awayStats.scored).toFixed(2)}
        · Conceded:
        ${awayStats.conceded === null
          ? "Unavailable"
          : Number(awayStats.conceded).toFixed(2)}
      </p>

      <h4>Recent matches</h4>

      ${renderRecentMatches(stats.recentMatches)}
    </div>
  `;
}

function renderHeadToHead(matches) {
  if (!matches || !matches.length) {
    return `<p class="muted">No head-to-head records available.</p>`;
  }

  return matches.map(match => `
    <div class="result-line">
      <span>
        ${escapeHTML(
          new Date(match.date).toLocaleDateString()
        )}
        · ${escapeHTML(match.home)}
        vs ${escapeHTML(match.away)}
      </span>

      <strong>
        ${match.homeGoals}-${match.awayGoals}
      </strong>
    </div>
  `).join("");
}

function renderInjuries(injuries) {
  if (!injuries || !injuries.length) {
    return `<p class="muted">No injury records returned. This does not confirm that every player is available.</p>`;
  }

  return injuries.map(item => `
    <div class="result-line">
      <span>
        <strong>${escapeHTML(item.player)}</strong>
        <br>
        ${escapeHTML(item.team)}
      </span>

      <span>
        ${escapeHTML(item.type)}
        · ${escapeHTML(item.reason)}
      </span>
    </div>
  `).join("");
}

async function researchFixture(fixture) {
  switchTab("analysis");

  const panel = ensureResearchPanel();

  panel.innerHTML = `
    <div class="notice">
      <strong>Researching ${escapeHTML(fixture.home)} vs ${escapeHTML(fixture.away)}</strong>
      <p>Retrieving recent matches, venue performance, head-to-head records and available injury information...</p>
    </div>
  `;

  $("predictionResult").innerHTML = "";
  activeResearch = null;
  latestPrediction = null;

  try {
    const response = await fetch(
      `/api/fixture/${encodeURIComponent(fixture.id)}/research`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error || "Match research could not be completed."
      );
    }

    activeResearch = data;

    const research = data.research;
    const availability = research.dataAvailability;

    $("homeTeam").value = data.fixture.home.name;
    $("awayTeam").value = data.fixture.away.name;

    const homeScored =
      research.home.home.scored ??
      research.home.averageScored;

    const homeConceded =
      research.home.home.conceded ??
      research.home.averageConceded;

    const awayScored =
      research.away.away.scored ??
      research.away.averageScored;

    const awayConceded =
      research.away.away.conceded ??
      research.away.averageConceded;

    if (homeScored !== null) {
      $("homeScored").value = homeScored.toFixed(2);
    }

    if (homeConceded !== null) {
      $("homeConceded").value = homeConceded.toFixed(2);
    }

    if (awayScored !== null) {
      $("awayScored").value = awayScored.toFixed(2);
    }

    if (awayConceded !== null) {
      $("awayConceded").value = awayConceded.toFixed(2);
    }

    panel.innerHTML = `
      <div class="result-box">
        <p class="eyebrow">MATCH RESEARCH</p>

        <h2>
          ${escapeHTML(data.fixture.home.name)}
          vs
          ${escapeHTML(data.fixture.away.name)}
        </h2>

        <p class="muted">
          ${escapeHTML(data.fixture.league)}
          · ${escapeHTML(data.fixture.country)}
          · ${escapeHTML(
            new Date(data.fixture.date).toLocaleString()
          )}
        </p>

        <div class="notice">
          <strong>Research source: API-Football</strong>
          <p>Bookmaker odds were not requested or used.</p>
        </div>

        <h3>Home team research</h3>
        ${renderTeamResearch(
          data.fixture.home,
          research.home
        )}

        <h3>Away team research</h3>
        ${renderTeamResearch(
          data.fixture.away,
          research.away
        )}

        <h3>Head-to-head history</h3>
        ${renderHeadToHead(research.headToHead)}

        <h3>Available injury information</h3>
        ${renderInjuries(research.injuries)}

        <h3>Data availability</h3>

        <p class="muted">
          Home recent matches:
          ${availability.homeLastMatches ? "Retrieved" : "Unavailable"}
        </p>

        <p class="muted">
          Away recent matches:
          ${availability.awayLastMatches ? "Retrieved" : "Unavailable"}
        </p>

        <p class="muted">
          Head-to-head:
          ${availability.headToHead ? "Retrieved" : "Unavailable"}
        </p>

        <p class="muted">
          Injury records:
          ${availability.injuries ? "Retrieved" : "Unavailable"}
        </p>

        <p class="muted">
          The model uses available scoring and conceding averages.
          Missing information is not treated as confirmed evidence.
        </p>

        <button
          class="primary-button wide-button"
          id="runResearchPrediction">
          Calculate match prediction
        </button>
      </div>
    `;

    $("runResearchPrediction").addEventListener(
      "click",
      () => calculatePrediction(true)
    );

  } catch (error) {
    panel.innerHTML = `
      <div class="notice">
        <strong>Research unavailable</strong>
        <p>${escapeHTML(error.message)}</p>
        <p>You can still use the manual analysis fields below.</p>
      </div>
    `;
  }
}

/* =========================================================
   PREDICTION ENGINE
========================================================= */

function calculatePrediction(fromResearch = false) {
  const home = $("homeTeam").value.trim();
  const away = $("awayTeam").value.trim();

  if (!home || !away ||
      home.toLowerCase() === away.toLowerCase()) {
    alert("Enter two different team names.");
    return;
  }

  const homeScored = number($("homeScored").value);
  const homeConceded = number($("homeConceded").value);
  const awayScored = number($("awayScored").value);
  const awayConceded = number($("awayConceded").value);

  const values = [
    homeScored,
    homeConceded,
    awayScored,
    awayConceded
  ];

  if (values.some(value =>
    value === null || value < 0 || value > 10
  )) {
    alert("Enter valid scoring and conceding averages between 0 and 10.");
    return;
  }

  // The home attack is compared with the away defence.
  // The away attack is compared with the home defence.
  const homeLambda = Math.max(
    0.05,
    (homeScored + awayConceded) / 2
  );

  const awayLambda = Math.max(
    0.05,
    (awayScored + homeConceded) / 2
  );

  let result;

  try {
    result = calculateModel(homeLambda, awayLambda);
  } catch (error) {
    alert(error.message);
    return;
  }

  const source = fromResearch && activeResearch
    ? "API-Football research"
    : "Manually supplied statistics";

  latestPrediction = {
    id: Date.now(),
    home,
    away,
    homeLambda,
    awayLambda,
    result,
    source,
    createdAt: new Date().toISOString()
  };

  $("predictionResult").innerHTML = `
    <div class="result-box">
      <p class="eyebrow">MODEL OUTPUT</p>

      <h2>
        ${escapeHTML(home)}
        vs
        ${escapeHTML(away)}
      </h2>

      <p class="muted">
        Data basis: ${escapeHTML(source)}
      </p>

      <p>
        Expected goals:
        <strong>
          ${homeLambda.toFixed(2)}
          -
          ${awayLambda.toFixed(2)}
        </strong>
      </p>

      <h3>1X2 probabilities</h3>
      ${resultLine("Home win", percentage(result.homeWin))}
      ${resultLine("Draw", percentage(result.draw))}
      ${resultLine("Away win", percentage(result.awayWin))}

      <h3>Double chance</h3>
      ${resultLine("1X", percentage(result.doubleChance1X))}
      ${resultLine("X2", percentage(result.doubleChanceX2))}
      ${resultLine("12", percentage(result.doubleChance12))}

      <h3>Over and under goals</h3>
      ${resultLine("Over 1.5", percentage(result.over15))}
      ${resultLine("Under 1.5", percentage(result.under15))}
      ${resultLine("Over 2.5", percentage(result.over25))}
      ${resultLine("Under 2.5", percentage(result.under25))}
      ${resultLine("Over 3.5", percentage(result.over35))}
      ${resultLine("Under 3.5", percentage(result.under35))}

      <h3>Both teams to score</h3>
      ${resultLine("BTTS Yes", percentage(result.bttsYes))}
      ${resultLine("BTTS No", percentage(result.bttsNo))}

      <h3>Most likely scorelines</h3>

      ${result.scores.map(item =>
        resultLine(
          item.score,
          percentage(item.probability)
        )
      ).join("")}

      <p class="muted">
        Model: Poisson with a provisional Dixon-Coles
        low-score adjustment. The adjustment has not yet
        been calibrated against historical FOTP results.
      </p>

      <p class="muted">
        Probabilities are model estimates, not guarantees.
        BTTS should be treated cautiously.
      </p>

      <button
        class="primary-button wide-button"
        id="savePrediction">
        Save prediction
      </button>
    </div>
  `;

  $("savePrediction").addEventListener(
    "click",
    savePrediction
  );
}

function resultLine(label, value) {
  return `
    <div class="result-line">
      <span>${escapeHTML(label)}</span>
      <strong>${escapeHTML(value)}</strong>
    </div>
  `;
}

$("calculate").addEventListener(
  "click",
  () => calculatePrediction(false)
);

/* =========================================================
   PREDICTION TRACKER
========================================================= */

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
  alert("Prediction saved.");
}

function predictedOutcome(result) {
  if (
    result.homeWin >= result.draw &&
    result.homeWin >= result.awayWin
  ) return "home";

  if (result.draw >= result.awayWin) {
    return "draw";
  }

  return "away";
}

function actualOutcome(home, away) {
  if (home > away) return "home";
  if (home < away) return "away";
  return "draw";
}

function renderTracker() {
  const history = getHistory();

  $("trackedCount").textContent = history.length;

  const settled = history.filter(item =>
    Number.isInteger(item.actualHome) &&
    Number.isInteger(item.actualAway)
  );

  const correct = settled.filter(item =>
    predictedOutcome(item.result) ===
    actualOutcome(item.actualHome, item.actualAway)
  ).length;

  $("accuracy").textContent = settled.length
    ? percentage(correct / settled.length)
    : "—";

  if (!history.length) {
    $("trackerList").innerHTML =
      `<p class="muted">No predictions saved yet.</p>`;
    return;
  }

  $("trackerList").innerHTML = history.map(item => {
    const isSettled =
      Number.isInteger(item.actualHome) &&
      Number.isInteger(item.actualAway);

    return `
      <article class="tracker-card">
        <strong>
          ${escapeHTML(item.home)}
          vs
          ${escapeHTML(item.away)}
        </strong>

        <p>
          Created:
          ${escapeHTML(
            new Date(item.createdAt).toLocaleString()
          )}
        </p>

        <p>
          Data source:
          ${escapeHTML(item.source || "Unknown")}
        </p>

        <p>
          Predicted outcome:
          ${escapeHTML(
            predictedOutcome(item.result).toUpperCase()
          )}
        </p>

        <p>
          Expected goals:
          ${Number(item.homeLambda).toFixed(2)}
          -
          ${Number(item.awayLambda).toFixed(2)}
        </p>

        ${
          isSettled
            ? `
              <p>
                Final score:
                ${item.actualHome}-${item.actualAway}
              </p>

              <p>
                Outcome:
                ${predictedOutcome(item.result) ===
                  actualOutcome(item.actualHome, item.actualAway)
                  ? "Correct"
                  : "Incorrect"}
              </p>
            `
            : `
              <div class="form-grid">
                <div>
                  <label>Actual home goals</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    id="actualHome${item.id}">
                </div>

                <div>
                  <label>Actual away goals</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    id="actualAway${item.id}">
                </div>
              </div>

              <button
                class="primary-button wide-button"
                data-settle="${item.id}">
                Record final score
              </button>
            `
        }

        <button
          class="secondary-button wide-button"
          data-delete="${item.id}">
          Delete prediction
        </button>
      </article>
    `;
  }).join("");
}

$("trackerList").addEventListener("click", event => {
  const settleButton = event.target.closest("[data-settle]");
  const deleteButton = event.target.closest("[data-delete]");

  if (settleButton) {
    settlePrediction(Number(settleButton.dataset.settle));
  }

  if (deleteButton) {
    deletePrediction(Number(deleteButton.dataset.delete));
  }
});

function settlePrediction(id) {
  const homeInput = $(`actualHome${id}`);
  const awayInput = $(`actualAway${id}`);

  if (!homeInput || !awayInput ||
      homeInput.value === "" ||
      awayInput.value === "") {
    alert("Enter both final scores.");
    return;
  }

  const home = Number(homeInput.value);
  const away = Number(awayInput.value);

  if (!Number.isInteger(home) ||
      !Number.isInteger(away) ||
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

  saveHistory(
    getHistory().filter(item => item.id !== id)
  );

  renderTracker();
}

/* =========================================================
   EXPORT
========================================================= */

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

$("exportData").addEventListener(
  "click",
  exportHistory
);

/* =========================================================
   BACKEND STATUS
========================================================= */

async function checkStatus() {
  try {
    const response = await fetch("/api/status");
    const data = await response.json();

    $("systemStatus").textContent =
      data.status === "online"
        ? "FOTP backend is online."
        : "Backend status unavailable.";

    $("providerStatus").textContent =
      data.providerConfigured
        ? "API-Football key detected. Fixture and research requests are enabled."
        : "API-Football key is not configured. Add API_FOOTBALL_KEY to Render environment variables.";

  } catch {
    $("systemStatus").textContent =
      "Unable to contact FOTP backend.";

    $("providerStatus").textContent =
      "Backend connection unavailable.";
  }
}

/* =========================================================
   START APPLICATION
========================================================= */

$("fixtureDate").value = localDate();

renderTracker();
checkStatus();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .catch(error => {
        console.warn("Service worker:", error.message);
      });
  });
}
