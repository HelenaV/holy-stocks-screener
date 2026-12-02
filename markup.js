(function () {
  const canvas = document.querySelector('#markupChart');
  const plot = document.createElement('canvas');
  const exitName = document.querySelector('#markupExitName');
  const figure = document.querySelector('#markupFigure');
  const status = document.querySelector('#markupStatus');
  const stopInput = document.querySelector('#markupStop');
  const timeInput = document.querySelector('#markupTime');
  const percentileInput = document.querySelector('#markupPercentile');
  const yearInput = document.querySelector('#markupYear');
  const trailingInput = document.querySelector('#markupTrailing');
  const trailingMinimumInput = document.querySelector('#markupTrailingMinimum');
  const redLines = document.querySelector('#markupRedLines');
  const grayLines = document.querySelector('#markupGrayLines');
  const redShare = document.querySelector('#markupRedShare');
  const winRate = document.querySelector('#markupWinRate');
  const [meanResult, wonResult, withoutGainResult, openResult] = ['Mean', 'Won', 'WithoutGain', 'Open'].map(
    name => document.querySelector('#markup' + name));
  const realizedEuros = document.querySelector('#markupRealizedEuros');
  const meanEuros = document.querySelector('#markupMeanEuros');
  const capitalEuros = document.querySelector('#markupCapitalEuros');
  const positionSize = 1000;
  const chartDays = 300;
  const euro = new Intl.NumberFormat('de-DE', {style: 'currency', currency: 'EUR'});
  const percent = new Intl.NumberFormat('de-DE', {
    style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero'
  });
  const number = new Intl.NumberFormat('de-DE');
  const shareFormat = new Intl.NumberFormat('de-DE', {style: 'percent', maximumFractionDigits: 1});
  const rFormat = new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero'
  });
  const date = new Intl.DateTimeFormat('de-DE', {dateStyle: 'medium', timeZone: 'UTC'});
  const dataPath = 'data/markup-r9/';
  const loadedYears = new Map();
  let catalog, data, request, selection = 0, paintHighlight;
  let visibleSeries = [];
  let visibleExits = [], exitMarkers = [], hoveredExit = null;

  function prepareSeries(series, bars) {
    const values = new Float64Array(Math.min(series.length, chartDays + 1));
    const windowSize = catalog.smoothingDays;
    let sum = 0;
    let minimum = Infinity, maximum = -Infinity, neverAboveRangeHeight = true;
    for (let day = 0; day < series.length; day++) {
      const offset = day * 4;
      if (bars[offset + 3] > 1) neverAboveRangeHeight = false;
      if (day < values.length) {
        sum += bars[offset + 2];
        if (day >= windowSize) sum -= bars[offset - windowSize * 4 + 2];
        // The price payload has Creek at 0. The chart uses the SC low at 0.
        const value = values[day] = 1 + sum / Math.min(day + 1, windowSize);
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
    return {...series, bars, values, minimum, maximum, neverAboveRangeHeight};
  }

  function findExit({bars, creekInRangeHeights}, initialStop, time, trailingMinimum) {
    const useTrailingStop = trailingMinimum !== null;
    let stop = initialStop;
    let peak = bars[3], pullback = null, exitNextOpen = false;
    let highestHigh = peak;
    for (let day = 1; day <= time && day * 4 < bars.length; day++) {
      const offset = day * 4;
      const open = bars[offset], low = bars[offset + 1], close = bars[offset + 2], high = bars[offset + 3];
      if (exitNextOpen) return {day, price: open};
      // Convert 20% of the absolute high back into Creek-relative range units.
      const highStop = highestHigh - 0.20 * (creekInRangeHeights + highestHigh);
      const intradayStop = useTrailingStop && highStop >= trailingMinimum
        ? Math.max(initialStop, highStop) : initialStop;
      if (open <= intradayStop || low <= intradayStop) {
        return {day, price: Math.min(open, intradayStop)};
      }
      if (day === time) return {day, price: close};
      if (!useTrailingStop) continue;
      highestHigh = Math.max(highestHigh, high);

      if (stop > initialStop && stop >= trailingMinimum && close < stop) {
        exitNextOpen = true;
      } else if (close > peak) {
        if (pullback !== null) stop = Math.max(stop, pullback);
        pullback = null;
        peak = high;
      } else if (high > peak && pullback === null) {
        peak = high;
      } else {
        pullback = pullback === null ? low : Math.min(pullback, low);
      }
    }
    return null;
  }

  function update() {
    if (!data) return;
    const stop = stopInput.valueAsNumber, time = timeInput.valueAsNumber;
    const percentile = percentileInput.valueAsNumber;
    const useTrailingStop = trailingInput.checked;
    const trailingMinimum = trailingMinimumInput.value === '' ? -Infinity : trailingMinimumInput.valueAsNumber;
    const validStop = Number.isFinite(stop);
    const validTime = Number.isSafeInteger(time) && time >= 1;
    const validPercentile = Number.isFinite(percentile) && percentile >= 0 && percentile <= 100;
    const validTrailingMinimum = !trailingMinimumInput.validity.badInput;
    stopInput.setAttribute('aria-invalid', !validStop);
    timeInput.setAttribute('aria-invalid', !validTime);
    percentileInput.setAttribute('aria-invalid', !validPercentile);
    trailingMinimumInput.setAttribute('aria-invalid', useTrailingStop && !validTrailingMinimum);
    visibleSeries = validPercentile
      ? data.series.filter(series => series.percentile >= percentile)
      : [];
    const shown = visibleSeries.length;
    const redCount = visibleSeries.filter(series => series.neverAboveRangeHeight).length;
    redLines.textContent = validPercentile ? number.format(redCount) : '—';
    grayLines.textContent = validPercentile ? number.format(shown - redCount) : '—';
    redShare.textContent = shown ? shareFormat.format(redCount / shown) : '—';
    const count = shown === data.series.length ? number.format(shown) :
      number.format(shown) + ' von ' + number.format(data.series.length);
    const symbols = new Set(visibleSeries.map(series => series.symbol)).size;
    const note = validPercentile ? count + ' Akkumulationen auf ' + number.format(symbols) +
      ' Aktien · Rakete-Kursarchiv · Kurse bis ' + date.format(new Date(data.end)) :
      'Gib ein Perzentil von 0 bis 100 ein.';
    if (status.textContent !== note) status.textContent = note;
    visibleExits = [];
    hoveredExit = null;
    exitName.textContent = '';
    canvas.style.cursor = '';
    let total = 0, profit = 0, won = 0, withoutGain = 0, open = 0;
    const valid = validStop && validTime && validPercentile && (!useTrailingStop || validTrailingMinimum);
    if (valid) {
      for (const series of visibleSeries) {
        const {bars, creekInRangeHeights} = series;
        const entry = bars[2];
        const risk = entry - stop;
        if (risk <= 0) continue;
        const exit = findExit(series, stop, time, useTrailingStop ? trailingMinimum : null);
        if (exit === null) {
          open++;
          continue;
        }
        const change = exit.price - entry;
        const r = change / risk;
        visibleExits.push({series, ...exit, r});
        total += r;
        profit += positionSize * change / (creekInRangeHeights + entry);
        if (exit.price > entry) won++;
        else withoutGain++;
      }
    }
    const closed = won + withoutGain;
    const capital = positionSize * (closed + open);
    const realizedReturn = closed ? ' (' + percent.format(profit / (positionSize * closed)) + ')' : '';
    meanResult.textContent = closed ? rFormat.format(total / closed) + ' R' : '—';
    realizedEuros.textContent = valid ? euro.format(profit) + realizedReturn : '—';
    meanEuros.textContent = closed ? euro.format(profit / closed) : '—';
    capitalEuros.textContent = valid ? euro.format(capital) : '—';
    wonResult.textContent = valid ? number.format(won) : '—';
    withoutGainResult.textContent = valid ? number.format(withoutGain) : '—';
    openResult.textContent = valid ? number.format(open) : '—';
    winRate.textContent = closed ? shareFormat.format(won / closed) : '—';
    draw();
  }

  function draw() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!data || !width || !height) return;
    const density = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    plot.width = canvas.width;
    plot.height = canvas.height;
    const ctx = plot.getContext('2d');
    ctx.scale(density, density);

    let minimum = 0, maximum = 1;
    for (const series of data.series) {
      minimum = Math.min(minimum, series.minimum);
      maximum = Math.max(maximum, series.maximum);
    }
    const plottedExits = visibleExits.filter(exit => exit.day <= chartDays);
    for (const {price} of plottedExits) {
      minimum = Math.min(minimum, price + 1);
      maximum = Math.max(maximum, price + 1);
    }
    const stop = stopInput.valueAsNumber, time = timeInput.valueAsNumber;
    const validStop = Number.isFinite(stop);
    const drawTime = Number.isSafeInteger(time) && time >= 1 && time <= chartDays;
    if (validStop) {
      minimum = Math.min(minimum, stop + 1);
      maximum = Math.max(maximum, stop + 1);
    }

    const left = width < 560 ? 78 : 148;
    const right = width - 20;
    const top = 36, bottom = height - 50;
    const x = day => left + day * (right - left) / chartDays;
    // Soft compression keeps the original range visible along with extreme moves.
    const scale = value => Math.asinh((value - 0.5) / 1.5);
    const low = scale(minimum) - 0.12, high = scale(maximum) + 0.12;
    const y = value => bottom - (scale(value) - low) / (high - low) * (bottom - top);

    ctx.font = '12px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#aaa';
    ctx.fillText('Abstand zum Creek in Range-Höhen', 16, 17);
    const grid = (x1, y1, x2, y2, color) => {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };
    for (const tick of [-100, -50, -25, -10, -5, -2, -1, 0, 1, 2, 5, 10, 25, 50, 100]) {
      const level = tick + 1;
      if (level < minimum || level > maximum) continue;
      grid(left, y(level), right, y(level), tick === 0 ? '#858585' : '#2b2b2b');
      ctx.fillStyle = tick === 0 ? '#d0d0d0' : '#aaa';
      ctx.textAlign = 'right';
      const labelOffset = tick === 0 ? -9 : tick === -1 ? 9 : 0;
      ctx.fillText(tick === 0 ? 'Creek' : tick === -1 ? 'SC-Tief' :
        (tick > 0 ? '+' : '−') + number.format(Math.abs(tick)), left - 8, y(level) + labelOffset);
    }

    const boxLeft = 12;
    ctx.fillStyle = '#2b2b2b';
    ctx.fillRect(boxLeft, y(1), left - boxLeft, y(0) - y(1));
    ctx.strokeStyle = '#858585';
    ctx.strokeRect(boxLeft, y(1), left - boxLeft, y(0) - y(1));
    ctx.fillStyle = '#e2e2e2';
    ctx.textAlign = 'center';
    ctx.fillText(width < 560 ? 'Range' : 'Akkumulation', (boxLeft + left) / 2, y(0.5));

    // Repeat the range boundaries at the right edge of the origin box.
    grid(left, top, left, bottom, '#6e6e6e');
    grid(left, bottom, right, bottom, '#4a4a4a');
    const tickCount = width < 560 ? 3 : 8;
    const tickUnit = width < 560 ? 50 : 100;
    const step = Math.ceil(chartDays / (tickCount * tickUnit)) * tickUnit;
    for (let day = 0; day <= chartDays; day += step) {
      grid(x(day), bottom, x(day), bottom + 5, '#777');
      ctx.fillStyle = '#aaa';
      ctx.fillText(number.format(day), x(day), bottom + 16);
    }
    ctx.fillText('Handelstage seit JAC-Erkennung', (left + right) / 2, bottom + 34);

    const trace = (context, {values}, stride) => {
      context.beginPath();
      context.moveTo(x(0), y(values[0]));
      const last = values.length - 1;
      for (let day = stride; day < last; day += stride) context.lineTo(x(day), y(values[day]));
      context.lineTo(x(last), y(values[last]));
      context.stroke();
    };
    const stride = Math.max(1, Math.ceil(chartDays / Math.max(1, right - left)));
    for (const series of visibleSeries) {
      ctx.strokeStyle = series.neverAboveRangeHeight ? 'rgba(255, 151, 153, 0.32)' : 'rgba(222, 222, 222, 0.18)';
      trace(ctx, series, stride);
    }

    const colors = getComputedStyle(canvas);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 4]);
    if (validStop) grid(left, y(stop + 1), right, y(stop + 1),
      colors.getPropertyValue('--stop-line').trim());
    if (drawTime) grid(x(time), top, x(time), bottom,
      colors.getPropertyValue('--time-line').trim());

    ctx.setLineDash([]);
    exitMarkers = plottedExits.map(exit => ({exit, x: x(exit.day), y: y(exit.price + 1)}));
    ctx.fillStyle = '#fff';
    for (const marker of exitMarkers) {
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 1.8, 0, 2 * Math.PI);
      ctx.fill();
    }
    const view = canvas.getContext('2d');
    paintHighlight = () => {
      view.clearRect(0, 0, canvas.width, canvas.height);
      view.drawImage(plot, 0, 0);
      if (!hoveredExit) return;
      const {day, price, series} = hoveredExit;
      view.save();
      view.scale(density, density);
      view.strokeStyle = hoveredExit.series.neverAboveRangeHeight ? '#ffafb0' : '#fff';
      view.lineWidth = 1.8;
      trace(view, series, 1);
      view.strokeStyle = '#fff';
      view.lineWidth = 1;
      view.beginPath();
      view.moveTo(x(day), y(series.values[day]));
      view.lineTo(x(day), y(price + 1));
      view.stroke();
      view.fillStyle = '#fff';
      view.beginPath();
      view.arc(x(day), y(price + 1), 3.5, 0, 2 * Math.PI);
      view.fill();
      view.restore();
    };
    paintHighlight();
  }

  function highlightExit(exit) {
    if (hoveredExit === exit) return;
    hoveredExit = exit;
    const symbol = exit?.series.symbol;
    const name = data.names?.[symbol];
    exitName.textContent = name ? name + ' · ' + symbol : symbol || '';
    canvas.style.cursor = exit ? 'pointer' : '';
    paintHighlight?.();
  }

  canvas.addEventListener('pointermove', event => {
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left - canvas.clientLeft;
    const y = event.clientY - bounds.top - canvas.clientTop;
    let nearest = null, nearestDistance = 7 ** 2;
    for (const marker of exitMarkers) {
      const distance = (x - marker.x) ** 2 + (y - marker.y) ** 2;
      if (distance < nearestDistance) {
        nearest = marker.exit;
        nearestDistance = distance;
      }
    }
    highlightExit(nearest);
  });
  canvas.addEventListener('pointerleave', () => highlightExit(null));

  new ResizeObserver(draw).observe(canvas);
  stopInput.addEventListener('input', update);
  timeInput.addEventListener('input', update);
  percentileInput.addEventListener('input', update);
  trailingInput.addEventListener('change', update);
  trailingMinimumInput.addEventListener('input', update);

  function loadYear(year) {
    if (!loadedYears.has(year)) {
      loadedYears.set(year, fetch(dataPath + year + '.bin.gz', {cache: 'no-cache'})
        .then(response => {
          if (!response.ok) throw new Error('Markup prices unavailable');
          return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        })
        .then(buffer => {
          const bars = new Float64Array(buffer);
          return catalog.byYear.get(year).map(series => {
            const end = series.offset + series.length * 4;
            if (end > bars.length) throw new Error('Incomplete Markup prices');
            return prepareSeries(series, bars.subarray(series.offset, end));
          });
        })
        .catch(error => {
          loadedYears.delete(year);
          throw error;
        }));
    }
    return loadedYears.get(year);
  }

  async function selectYear() {
    const currentSelection = ++selection;
    const year = yearInput.value;
    const years = year ? [year] : [...catalog.byYear.keys()];
    status.textContent = 'Kursverläufe ' + (year ? 'für ' + year : 'für alle Jahre') + ' werden geladen …';
    data = null;
    exitMarkers = [];
    paintHighlight = null;
    exitName.textContent = '';
    canvas.style.visibility = 'hidden';
    for (const result of [redLines, grayLines, redShare, winRate, meanResult, wonResult,
      withoutGainResult, openResult, realizedEuros, meanEuros, capitalEuros]) {
      result.textContent = '—';
    }
    try {
      const series = [];
      for (let first = 0; first < years.length; first += 3) {
        const batch = await Promise.all(years.slice(first, first + 3).map(loadYear));
        if (currentSelection !== selection) return;
        for (const cohort of batch) series.push(...cohort);
        if (!year) status.textContent = 'Kursverläufe werden geladen · ' +
          number.format(series.length) + ' von ' + number.format(catalog.series.length);
      }
      data = {...catalog, series};
      canvas.style.visibility = '';
      update();
    } catch (error) {
      if (currentSelection === selection) status.textContent = 'Kursverläufe konnten nicht geladen werden.';
    }
  }

  yearInput.addEventListener('change', selectYear);
  async function show() {
    if (request) return request;
    if (data) return draw();
    if (catalog) return selectYear();
    status.textContent = 'Kursverläufe werden geladen …';
    request = fetch(dataPath + 'index.json', {cache: 'no-cache'})
      .then(response => {
        if (!response.ok) throw new Error('Markup data unavailable');
        return response.json();
      })
      .then(result => {
        catalog = {...result, byYear: new Map()};
        for (const series of result.series) {
          const year = series.detected.slice(0, 4);
          if (!catalog.byYear.has(year)) catalog.byYear.set(year, []);
          catalog.byYear.get(year).push(series);
        }
        catalog.byYear = new Map([...catalog.byYear].sort(([left], [right]) => left.localeCompare(right)));
        for (const year of catalog.byYear.keys()) yearInput.add(new Option(year, year));
        figure.hidden = false;
        return selectYear();
      })
      .catch(() => { status.textContent = 'Kursverläufe konnten nicht geladen werden.'; })
      .finally(() => { request = null; });
    return request;
  }

  window.HolyStocksMarkup = {show};
})();
