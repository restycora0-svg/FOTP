
"use strict";

const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_FOOTBALL_KEY;
const API_BASE = "https://v3.football.api-sports.io";

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function cacheGet(key) {
  const item = cache.get(key);
  if (!item) return null;

  if (Date.now() - item.time > CACHE_TTL) {
    cache.delete(key);
    return null;
  }

  return item.value;
}

function cacheSet(key, value) {
  cache.set(key, { time: Date.now(), value });

  if (cache.size > 300) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;

  const date = new Date(`${value}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

async function apiRequest(endpoint) {
  if (!API_KEY) {
    throw new Error("FOOTBALL_API_NOT_CONFIGURED");
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    headers: {
      "x-apisports-key": API_KEY
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`FOOTBALL_API_HTTP_${response.status}`);
  }

  const data = await response.json();

  if (data.errors && Object.keys(data.errors).length) {
    throw new Error("FOOTBALL_API_PROVIDER_ERROR");
  }

  return data.response || [];
}

async function cachedRequest(key, endpoint) {
  const existing = cacheGet(key);
  if (existing !== null) return existing;

  const result = await apiRequest(endpoint);
  cacheSet(key, result);

  return result;
}

function completed(match) {
  return ["FT", "AET", "PEN"].includes(
    match.fixture?.status?.short
  );
}

function teamMatchResult(match, teamId) {
  const isHome = match.teams.home.id === teamId;
  const scored = isHome ? match.goals.home : match.goals.away;
  const conceded = isHome ? match.goals.away : match.goals.home;

  if (scored === null || conceded === null) return null;

  return {
    date: match.fixture.date,
    opponent: isHome
      ? match.teams.away.name
      : match.teams.home.name,
    venue: isHome ? "home" : "away",
    scored,
    conceded,
    result: scored > conceded
      ? "W"
      : scored < conceded
        ? "L"
        : "D"
  };
}

function average(values) {
  if (!values.length) return null;

  return values.reduce((sum, value) => sum + value, 0) /
    values.length;
}

function summarizeTeam(matches, teamId) {
  const games = matches
    .filter(completed)
    .map(match => teamMatchResult(match, teamId))
    .filter(Boolean)
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  const homeGames = games.filter(game => game.venue === "home");
  const awayGames = games.filter(game => game.venue === "away");

  const lastFive = games.slice(0, 5);
  const wins = games.filter(game => game.result === "W").length;
  const draws = games.filter(game => game.result === "D").length;
  const losses = games.filter(game => game.result === "L").length;

  const points = games.reduce((total, game) => {
    return total + (
      game.result === "W" ? 3 :
      game.result === "D" ? 1 : 0
    );
  }, 0);

  function venueStats(list) {
    return {
      matches: list.length,
      scored: average(list.map(game => game.scored)),
      conceded: average(list.map(game => game.conceded))
    };
  }

  return {
    matchesPlayed: games.length,
    form: games.slice(0, 10).map(game => game.result).join(""),
    lastFiveForm: lastFive.map(game => game.result).join(""),
    wins,
    draws,
    losses,
    points,
    goalsScored: games.reduce((sum, game) => sum + game.scored, 0),
    goalsConceded: games.reduce((sum, game) => sum + game.conceded, 0),
    averageScored: average(games.map(game => game.scored)),
    averageConceded: average(games.map(game => game.conceded)),
    home: venueStats(homeGames),
    away: venueStats(awayGames),
    recentMatches: games.slice(0, 10)
  };
}

function safeError(error) {
  if (error.message === "FOOTBALL_API_NOT_CONFIGURED") {
    return "Football data provider key has not been configured.";
  }

  if (error.name === "TimeoutError") {
    return "The football data provider took too long to respond.";
  }

  return "The football data provider could not complete this request.";
}

app.get("/api/status", (req, res) => {
  res.json({
    app: "FOTP",
    status: "online",
    providerConfigured: Boolean(API_KEY),
    provider: "API-Football",
    cacheMinutes: CACHE_TTL / 60000,
    predictionPolicy:
      "Bookmaker odds are never requested or used by the prediction engine."
  });
});

app.get("/api/fixtures", async (req, res) => {
  const date = req.query.date;

  if (!validDate(date)) {
    return res.status(400).json({
      error: "Provide a valid date in YYYY-MM-DD format.",
      fixtures: []
    });
  }

  if (!API_KEY) {
    return res.status(503).json({
      error: "Football data provider is not configured.",
      fixtures: []
    });
  }

  try {
    const data = await cachedRequest(
      `fixtures:${date}`,
      `/fixtures?date=${encodeURIComponent(date)}`
    );

    const fixtures = data.map(item => ({
      id: item.fixture.id,
      date: item.fixture.date,
      timestamp: item.fixture.timestamp,
      status: item.fixture.status.short,
      statusLong: item.fixture.status.long,
      elapsed: item.fixture.status.elapsed,
      league: item.league.name,
      country: item.league.country,
      leagueId: item.league.id,
      season: item.league.season,
      round: item.league.round,
      homeId: item.teams.home.id,
      awayId: item.teams.away.id,
      home: item.teams.home.name,
      away: item.teams.away.name,
      homeLogo: item.teams.home.logo,
      awayLogo: item.teams.away.logo,
      homeGoals: item.goals.home,
      awayGoals: item.goals.away
    }));

    res.json({
      date,
      count: fixtures.length,
      fixtures
    });
  } catch (error) {
    console.error("Fixture request:", error.message);

    res.status(502).json({
      error: safeError(error),
      fixtures: []
    });
  }
});

app.get("/api/fixture/:id/research", async (req, res) => {
  const fixtureId = Number(req.params.id);

  if (!Number.isInteger(fixtureId) || fixtureId <= 0) {
    return res.status(400).json({
      error: "Invalid fixture ID."
    });
  }

  if (!API_KEY) {
    return res.status(503).json({
      error: "Football data provider is not configured."
    });
  }

  const cacheKey = `research:${fixtureId}`;
  const existing = cacheGet(cacheKey);

  if (existing !== null) {
    return res.json(existing);
  }

  try {
    const fixtureRows = await apiRequest(
      `/fixtures?id=${fixtureId}`
    );

    if (!fixtureRows.length) {
      return res.status(404).json({
        error: "Fixture was not found."
      });
    }

    const fixture = fixtureRows[0];
    const homeId = fixture.teams.home.id;
    const awayId = fixture.teams.away.id;
    const season = fixture.league.season;

    const requests = await Promise.allSettled([
      apiRequest(
        `/fixtures?team=${homeId}&last=10&season=${season}`
      ),
      apiRequest(
        `/fixtures?team=${awayId}&last=10&season=${season}`
      ),
      apiRequest(
        `/fixtures/headtohead?h2h=${homeId}-${awayId}&last=10`
      ),
      apiRequest(
        `/injuries?fixture=${fixtureId}`
      )
    ]);

    const homeMatches =
      requests[0].status === "fulfilled" ? requests[0].value : [];

    const awayMatches =
      requests[1].status === "fulfilled" ? requests[1].value : [];

    const h2hMatches =
      requests[2].status === "fulfilled" ? requests[2].value : [];

    const injuryRows =
      requests[3].status === "fulfilled" ? requests[3].value : [];

    const home = summarizeTeam(homeMatches, homeId);
    const away = summarizeTeam(awayMatches, awayId);

    const headToHead = h2hMatches
      .filter(completed)
      .sort((a, b) =>
        new Date(b.fixture.date) - new Date(a.fixture.date)
      )
      .map(match => ({
        date: match.fixture.date,
        home: match.teams.home.name,
        away: match.teams.away.name,
        homeGoals: match.goals.home,
        awayGoals: match.goals.away
      }));

    const injuries = injuryRows.map(item => ({
      player: item.player?.name || "Unknown player",
      team: item.team?.name || "Unknown team",
      type: item.player?.type || "Not specified",
      reason: item.player?.reason || "Not specified"
    }));

    const result = {
      fixture: {
        id: fixture.fixture.id,
        date: fixture.fixture.date,
        venue: fixture.fixture.venue?.name || null,
        referee: fixture.fixture.referee || null,
        status: fixture.fixture.status.short,
        league: fixture.league.name,
        country: fixture.league.country,
        season,
        home: {
          id: homeId,
          name: fixture.teams.home.name,
          logo: fixture.teams.home.logo
        },
        away: {
          id: awayId,
          name: fixture.teams.away.name,
          logo: fixture.teams.away.logo
        }
      },
      research: {
        home,
        away,
        headToHead,
        injuries,
        dataAvailability: {
          homeLastMatches: requests[0].status === "fulfilled",
          awayLastMatches: requests[1].status === "fulfilled",
          headToHead: requests[2].status === "fulfilled",
          injuries: requests[3].status === "fulfilled"
        }
      },
      methodology: {
        source: "API-Football",
        bookmakerOddsUsed: false,
        note:
          "Research is based on retrieved football match data. Missing data is not treated as confirmed information."
      }
    };

    cacheSet(cacheKey, result);
    res.json(result);
  } catch (error) {
    console.error("Research request:", error.message);

    res.status(502).json({
      error: safeError(error)
    });
  }
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    app: "FOTP"
  });
});

app.use((req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`FOTP running on port ${PORT}`);
});
