// Nearby-places search that runs in the visitor's own browser, using free OpenStreetMap data.
// Exposes:
//   window.createCrawler(lat, lon, label, {radius, exclude}) -> { next(), done() }
//       Loads places one page at a time (about one request per second, Nominatim's policy),
//       across every category below. Each next() returns the new places found (with websites).
//   window.findPlacesNear(lat, lon, label, {radius, exclude}) -> { label, places }
//       One-shot backup search using Photon and Overpass, for when Nominatim is unavailable.
//   window.geocodePlace(text) -> [{ label, lat, lon }]  (for the location picker)
//   window.labelFromPlaces(places) -> "Town, ST"
(function () {
  // [label, social, novelty, pace, outdoors, structure, search words, OSM tags]
  const GROUPS = [
    ["Restaurant", 55, 45, 30, 10, 45, ["restaurant"], ["amenity:restaurant"]],
    ["Café", 30, 30, 15, 15, 10, ["cafe", "coffee shop"], ["amenity:cafe", "shop:coffee"]],
    ["Bar", 70, 40, 40, 10, 25, ["bar"], ["amenity:bar"]],
    ["Pub", 65, 35, 35, 10, 30, ["pub"], ["amenity:pub"]],
    ["Park", 35, 30, 40, 95, 10, ["park"], ["leisure:park"]],
    ["Fast food", 40, 20, 30, 10, 5, ["fast food"], ["amenity:fast_food"]],
    ["Brewery", 60, 50, 30, 20, 25, ["brewery"], ["craft:brewery", "amenity:pub", "amenity:bar", "amenity:restaurant"]],
    ["Museum", 25, 65, 15, 10, 40, ["museum"], ["tourism:museum"]],
    ["Ice cream", 40, 25, 15, 35, 5, ["ice cream"], ["amenity:ice_cream", "shop:ice_cream"]],
    ["Bakery", 30, 30, 15, 10, 5, ["bakery"], ["shop:bakery"]],
    ["Theater", 60, 60, 25, 5, 95, ["theatre"], ["amenity:theatre"]],
    ["Cinema", 50, 40, 10, 0, 90, ["cinema"], ["amenity:cinema"]],
    ["Music venue", 80, 60, 60, 10, 85, ["music venue"], ["amenity:music_venue"]],
    ["Nightclub", 95, 55, 90, 5, 40, ["nightclub"], ["amenity:nightclub"]],
    ["Bookstore", 15, 40, 10, 5, 10, ["bookshop"], ["shop:books"]],
    ["Library", 10, 30, 5, 0, 25, ["library"], ["amenity:library"]],
    ["Gallery", 25, 70, 10, 5, 35, ["art gallery", "arts centre"], ["tourism:gallery", "amenity:arts_centre"]],
    ["Gym", 40, 25, 85, 5, 40, ["gym"], ["leisure:fitness_centre"]],
    ["Sports center", 55, 35, 85, 15, 55, ["sports centre"], ["leisure:sports_centre"]],
    ["Bowling", 70, 40, 50, 5, 40, ["bowling alley"], ["leisure:bowling_alley"]],
    ["Escape room", 60, 80, 45, 5, 90, ["escape room"], ["leisure:escape_game"]],
    ["Arcade", 70, 50, 55, 5, 15, ["arcade"], ["leisure:amusement_arcade"]],
    ["Mini golf", 55, 45, 45, 85, 30, ["miniature golf"], ["leisure:miniature_golf"]],
    ["Golf course", 40, 30, 55, 95, 60, ["golf course"], ["leisure:golf_course"]],
    ["Pool", 50, 30, 75, 40, 40, ["swimming pool"], ["leisure:swimming_pool", "leisure:water_park"]],
    ["Ice rink", 60, 50, 75, 10, 60, ["ice rink"], ["leisure:ice_rink"]],
    ["Nature area", 20, 45, 55, 98, 10, ["nature reserve"], ["leisure:nature_reserve"]],
    ["Garden", 20, 35, 15, 90, 10, ["garden"], ["leisure:garden"]],
    ["Attraction", 55, 65, 40, 60, 30, ["attraction", "zoo"], ["tourism:attraction", "tourism:theme_park", "tourism:zoo", "tourism:aquarium"]],
    ["Winery", 45, 55, 20, 50, 40, ["winery"], ["craft:winery", "shop:wine"]],
    ["Dance studio", 70, 70, 85, 5, 85, ["dance studio"], ["leisure:dance"]],
    ["Community center", 55, 45, 35, 10, 70, ["community centre"], ["amenity:community_centre"]],
    // Trails are searched with the town name (see createCrawler) and don't need a website.
    ["Trail", 25, 50, 80, 98, 10, [], ["highway:path", "highway:footway", "highway:bridleway", "highway:cycleway",
      "highway:track", "route:hiking", "route:foot", "highway:trailhead"]],
  ];
  const TRAIL_NAME = /\b(trail|trails|path|loop|greenway|trailhead)\b/i;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function miles(lat1, lon1, lat2, lon2) {
    const R = 3958.8, r = (d) => (d * Math.PI) / 180;
    const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  // "123 Main St, State College, PA 16801" from whatever address parts we have.
  function fmtAddr(a) {
    const street = [a.housenumber, a.street].filter(Boolean).join(" ");
    const stateZip = [a.state, a.postcode].filter(Boolean).join(" ");
    return [street, a.town, stateZip].filter(Boolean).join(", ");
  }

  function cleanUrl(u) {
    if (!u) return "";
    u = String(u).trim().split(";")[0];
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    try { return new URL(u).href; } catch { return ""; }
  }

  const goodImage = (u) => /^https:\/\/\S+\.(jpe?g|png|webp)(\?\S*)?$/i.test(u || "");

  function toPlace(g, name, lat, lon, uLat, uLon, osmType, osmId, info, label) {
    const dist = miles(uLat, uLon, lat, lon);
    const town = info.town || "";
    return {
      id: `nb-${osmType[0]}${osmId}`,
      osm: `${osmType[0].toUpperCase()}${osmId}`,
      name: String(name).slice(0, 80),
      type: g[0],
      area: (town || (label || "").split(",")[0] || "Nearby").slice(0, 40),
      addr: fmtAddr(info) || [town, label].filter(Boolean)[0] || "",
      website: cleanUrl(info.website),
      line: `${/^[AEIOU]/.test(g[0]) ? "An" : "A"} ${g[0].toLowerCase()}${town ? ` in ${town}` : " nearby"}.`,
      dist: Math.round(dist * 10) / 10,
      lat, lon,
      source: `https://www.openstreetmap.org/${osmType}/${osmId}`,
      tags: g.slice(1, 6),
    };
  }

  // Turn one Nominatim result row into a place (or null if it doesn't fit).
  function fromNominatim(row, g, uLat, uLon, label) {
    const tag = `${row.category}:${row.type}`;
    if (!row.name || !g[7].includes(tag)) return null;
    const a = row.address || {}, x = row.extratags || {};
    const iso = a["ISO3166-2-lvl4"] || "";
    const town = a.city || a.town || a.village || a.hamlet || a.suburb || "";
    const p = toPlace(g, row.name, Number(row.lat), Number(row.lon), uLat, uLon, row.osm_type, row.osm_id, {
      housenumber: a.house_number, street: a.road || a.pedestrian || a.footway || a.path, town,
      state: iso.startsWith("US-") ? iso.slice(3) : a.state, postcode: a.postcode,
      website: x.website || x["contact:website"] || x.url,
    }, label);
    if (goodImage(x.image)) p.image = x.image;
    if (x.wikidata) p.wikidata = String(x.wikidata).split(";")[0].trim();
    if (x.wikimedia_commons) p.commons = String(x.wikimedia_commons).split(";")[0].trim();
    // Details for the "Learn more" panel, when the map lists them.
    if (x.opening_hours) p.hours = String(x.opening_hours).slice(0, 200);
    const phone = x.phone || x["contact:phone"];
    if (phone) p.phone = String(phone).split(";")[0].trim().slice(0, 30);
    if (x.description) p.desc = String(x.description).slice(0, 400);
    // Food details for the food quiz: listed cuisines and diet options.
    p.cuisine = String(x.cuisine || "").toLowerCase().split(/[;,]/).map((s) => s.trim()).filter(Boolean);
    const yes = (k) => /^(yes|only)$/i.test(x["diet:" + k] || "");
    p.diet = { vegetarian: yes("vegetarian"), vegan: yes("vegan"), gluten_free: yes("gluten_free"), halal: yes("halal"), kosher: yes("kosher") };
    if (g[0] === "Trail") {
      if (!TRAIL_NAME.test(row.name) && !/^route:|trailhead/.test(tag)) return null; // skip ordinary sidewalks
      p.trail = true;
      p.website = "";
      p.trailUrl = `https://www.openstreetmap.org/${row.osm_type}/${row.osm_id}`;
      p.line = `A trail${town ? ` near ${town}` : " nearby"}.`;
    }
    return p;
  }

  // ---------- Continuous loader (Nominatim) ----------
  window.createCrawler = function (uLat, uLon, label, opts = {}) {
    const radius = Math.max(3, Math.min(60, Number(opts.radius) || 7));
    const seen = new Set((opts.exclude || []).map((s) => String(s).toLowerCase()));
    const dLat = radius / 69, dLon = dLat / Math.max(0.2, Math.cos((uLat * Math.PI) / 180));
    const viewbox = [uLon - dLon, uLat + dLat, uLon + dLon, uLat - dLat].map((n) => n.toFixed(4)).join(",");
    // Which categories to load (food, activities or both); default everything.
    const groups = opts.groups ? GROUPS.filter((g) => opts.groups.includes(g[0])) : GROUPS;
    // Every category word, first page; then a second page for any word whose first page was full.
    const tasks = [];
    const trail = groups.find((g) => g[0] === "Trail");
    const town = String(opts.town || label || "").split(",")[0].trim();
    if (trail && town) for (const w of [`trail ${town}`, `trails ${town}`, `trailhead ${town}`]) tasks.push({ g: trail, w, page: 0, loose: true });
    for (const g of groups) for (const w of g[6]) tasks.push({ g, w, page: 0 });
    for (const g of groups) for (const w of g[6]) tasks.push({ g, w, page: 1 });
    const pages = {}; // word -> { ids: [place_id], full: bool }
    let i = 0, failures = 0, okCount = 0;

    async function next() {
      while (i < tasks.length) {
        const t = tasks[i++];
        if (t.page > 0 && !(pages[t.w] && pages[t.w].full)) continue; // no second page needed
        const started = Date.now();
        const out = [];
        try {
          // Trail searches use the town name, so they're only biased to the box, not limited to it.
          const qs = new URLSearchParams({ q: t.w, format: "jsonv2", limit: "40", viewbox, bounded: t.loose ? "0" : "1",
            addressdetails: "1", extratags: "1", "accept-language": "en" });
          if (t.page > 0) qs.set("exclude_place_ids", pages[t.w].ids.join(","));
          const r = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, { signal: AbortSignal.timeout(8000) });
          if (!r.ok) throw new Error("Nominatim " + r.status);
          const rows = await r.json();
          failures = 0; okCount++;
          const rec = pages[t.w] || (pages[t.w] = { ids: [] });
          rec.ids.push(...rows.map((x) => x.place_id));
          rec.full = rows.length >= 40;
          for (const row of rows) {
            const p = fromNominatim(row, t.g, uLat, uLon, label);
            if (!p || p.dist > radius * 1.5) continue;
            const k = p.name.toLowerCase();
            if (seen.has(k) || seen.has(p.id)) continue;
            seen.add(k); seen.add(p.id);
            p.enriched = true;
            out.push(p);
          }
        } catch (e) {
          failures++;
          if (failures >= 3 && okCount === 0) { i = tasks.length; throw new Error("unavailable"); }
        }
        const wait = 1100 - (Date.now() - started);
        if (wait > 0) await sleep(wait);
        return out;
      }
      return null; // finished this area
    }
    return { next, done: () => i >= tasks.length, radius };
  };

  // ---------- One-shot backup search (Photon, then Overpass) ----------
  async function viaPhoton(uLat, uLon, label, radius) {
    const dLat = radius / 69, dLon = dLat / Math.max(0.2, Math.cos((uLat * Math.PI) / 180));
    const bbox = [uLon - dLon, uLat - dLat, uLon + dLon, uLat + dLat].map((n) => n.toFixed(4)).join(",");
    const deadline = Date.now() + 12000;
    const out = [];
    let i = 0, ok = 0;
    async function worker() {
      while (i < GROUPS.length && Date.now() < deadline) {
        const g = GROUPS[i++];
        const qs = new URLSearchParams({ q: g[6][0], lat: uLat, lon: uLon, limit: "8", bbox, lang: "en" });
        g[7].forEach((t) => qs.append("osm_tag", t));
        try {
          const r = await fetch(`https://photon.komoot.io/api/?${qs}`, { signal: AbortSignal.timeout(6000) });
          if (!r.ok) continue;
          ok++;
          for (const f of (await r.json()).features || []) {
            const p = f.properties || {}, c = f.geometry?.coordinates || [];
            if (!p.name || !Number.isFinite(c[1])) continue;
            const type = { N: "node", W: "way", R: "relation" }[p.osm_type] || "node";
            out.push(toPlace(g, p.name, c[1], c[0], uLat, uLon, type, p.osm_id,
              { housenumber: p.housenumber, street: p.street, town: p.city || p.town || p.village || "", state: p.state, postcode: p.postcode }, label));
          }
        } catch { /* next category */ }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    return ok ? out : null;
  }

  async function viaOverpass(uLat, uLon, label, radius) {
    const a = `(around:${Math.round(Math.min(radius, 15) * 1609)},${uLat},${uLon})`;
    const byKey = {};
    GROUPS.forEach((g) => g[7].forEach((t) => { const [k, v] = t.split(":"); (byKey[k] ||= new Set()).add(v); }));
    const q = `[out:json][timeout:25];(${Object.entries(byKey).map(([k, vs]) => `nwr["${k}"~"^(${[...vs].join("|")})$"]["name"]["website"]${a};`).join("")});out center tags 300;`;
    const stop = Date.now() + 20000;
    for (const url of ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]) {
      const left = stop - Date.now();
      if (left < 3000) break;
      try {
        const r = await fetch(url, { method: "POST", body: "data=" + encodeURIComponent(q), signal: AbortSignal.timeout(left) });
        if (!r.ok) continue;
        const out = [];
        for (const el of (await r.json()).elements || []) {
          const t = el.tags || {};
          const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
          if (!t.name || !Number.isFinite(lat)) continue;
          const g = GROUPS.find((gr) => gr[7].some((tag) => { const [k, v] = tag.split(":"); return t[k] === v; }));
          if (!g) continue;
          out.push(toPlace(g, t.name, lat, lon, uLat, uLon, el.type, el.id,
            { housenumber: t["addr:housenumber"], street: t["addr:street"], town: t["addr:city"] || "", state: t["addr:state"], postcode: t["addr:postcode"],
              website: t.website || t["contact:website"] || t.url }, label));
        }
        if (out.length) return out;
      } catch { /* next server */ }
    }
    return null;
  }

  // Address + website lookup for backup results (one Nominatim request).
  async function enrich(places) {
    const ids = places.map((p) => p.osm).filter(Boolean).slice(0, 50);
    if (!ids.length) return;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/lookup?format=jsonv2&addressdetails=1&extratags=1&accept-language=en&osm_ids=${ids.join(",")}`,
        { signal: AbortSignal.timeout(8000) });
      if (!r.ok) return;
      const byId = {};
      for (const row of await r.json()) byId[`${row.osm_type[0].toUpperCase()}${row.osm_id}`] = row;
      for (const p of places) {
        const row = byId[p.osm];
        if (!row) continue;
        const a = row.address || {}, x = row.extratags || {};
        const iso = a["ISO3166-2-lvl4"] || "";
        const addr = fmtAddr({ housenumber: a.house_number, street: a.road || a.pedestrian || a.footway || a.path,
          town: a.city || a.town || a.village || a.hamlet || a.suburb || "", state: iso.startsWith("US-") ? iso.slice(3) : a.state, postcode: a.postcode });
        if (addr) p.addr = addr;
        if (!p.website) p.website = cleanUrl(x.website || x["contact:website"] || x.url);
        if (!p.image && goodImage(x.image)) p.image = x.image;
        if (!p.wikidata && x.wikidata) p.wikidata = String(x.wikidata).split(";")[0].trim();
        if (!p.commons && x.wikimedia_commons) p.commons = String(x.wikimedia_commons).split(";")[0].trim();
      }
    } catch { /* keep what we have */ }
  }

  window.findPlacesNear = async function (lat, lon, label, opts = {}) {
    const radius = Math.max(3, Math.min(60, Number(opts.radius) || 7));
    const skip = new Set((opts.exclude || []).map((s) => String(s).toLowerCase()));
    let found = await viaPhoton(lat, lon, label, radius);
    if (!found || found.length < 6) found = (found || []).concat((await viaOverpass(lat, lon, label, radius)) || []);
    if (!found.length) throw new Error("The free map services aren't responding right now. Try again in a few minutes.");
    const uniq = [], seen = new Set();
    for (const p of found.sort((a, b) => a.dist - b.dist)) {
      const k = p.name.toLowerCase();
      if (seen.has(k) || skip.has(k) || skip.has(p.id) || p.dist > radius * 1.5) continue;
      seen.add(k); uniq.push(p);
    }
    const candidates = uniq.slice(0, 40);
    await enrich(candidates);
    const places = candidates;
    if (!places.length) throw new Error("We couldn't find places near you.");
    return { label, places };
  };

  // ---------- Location picker ----------
  window.geocodePlace = async function (text) {
    const qs = new URLSearchParams({ q: text, format: "jsonv2", limit: "5", addressdetails: "1", "accept-language": "en" });
    const r = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("Location search isn't responding. Try again in a moment.");
    return (await r.json()).map((row) => {
      const a = row.address || {};
      const iso = a["ISO3166-2-lvl4"] || "";
      const town = a.city || a.town || a.village || a.hamlet || a.county || row.name || "";
      const region = iso.startsWith("US-") ? iso.slice(3) : (a.state || a.country || "");
      return { label: [town, region].filter(Boolean).join(", "), full: row.display_name, lat: Number(row.lat), lon: Number(row.lon) };
    }).filter((x) => Number.isFinite(x.lat));
  };

  // Most common "Town, ST" among places' addresses.
  window.labelFromPlaces = function (places) {
    const counts = {};
    for (const p of places || []) {
      const m = (p.addr || "").match(/,\s*([^,]+),\s*([A-Z]{2})\b/);
      if (m) { const k = `${m[1].trim()}, ${m[2]}`; counts[k] = (counts[k] || 0) + 1; }
    }
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || "";
  };
})();
