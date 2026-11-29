
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_FOOTBALL_KEY;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/status", (req, res) => {
  res.json({
    app: "FOTP",
    status: "online",
    providerConfigured: Boolean(API_KEY),
    predictionPolicy: "Bookmaker odds are never used for predictions."
  });
});

app.get("/api/fixtures", async (req, res) => {
  const date = req.query.date;

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({
      error: "Provide a date in YYYY-MM-DD format."
    });
  }

  if (!API_KEY) {
    return res.status(503).json({
      error: "Football data provider is not configured.",
      fixtures: []
    });
  }

  try {
    const response = await fetch(
      `https://v3.football.api-sports.io/fixtures?date=${date}`,
      {
        headers: {
          "x-apisports-key": API_KEY
        }
      }
    );

    if (!response.ok) {
      return res.status(response.status).json({
        error: "Football data provider request failed."
      });
    }

    const data = await response.json();

    const fixtures = (data.response || []).map(item => ({
      id: item.fixture.id,
      date: item.fixture.date,
      status: item.fixture.status.short,
      league: item.league.name,
      country: item.league.country,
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
    console.error("Fixture request failed:", error.message);

    res.status(500).json({
      error: "Unable to retrieve fixtures."
    });
  }
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`FOTP running on port ${PORT}`);
});
