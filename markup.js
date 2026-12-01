(function () {
  const canvas = document.querySelector('#markupChart');
  const exitName = document.querySelector('#markupExitName');
  const figure = document.querySelector('#markupFigure');
  const status = document.querySelector('#markupStatus');
  const stopInput = document.querySelector('#markupStop');
  const timeInput = document.querySelector('#markupTime');
  const percentileInput = document.querySelector('#markupPercentile');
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
  let data, request;
  let visibleSeries = [];
  let visibleExits = [], exitMarkers = [], hoveredExit = null;

  function smoothCloses(bars, windowSize) {
    let sum = 0;
    return bars.map(([, , close], day) => {
      sum += close;
      if (day >= windowSize) sum -= bars[day - windowSize][2];
      // The price payload has Creek at 0. The chart uses the SC low at 0.
      return 1 + sum / Math.min(day + 1, windowSize);
    });
  }

  function findExit({bars, creekInRangeHeights}, initialStop, time, trailingMinimum) {
    const useTrailingStop = trailingMinimum !== null;
    let stop = initialStop;
    let peak = bars[0][3], pullback = null, exitNextOpen = false;
    let highestHigh = peak;
    for (let day = 1; day <= time && day < bars.length; day++) {
      const [open, low, close, high] = bars[day];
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
      ' Aktien · Backtest ' + data.run + ' · Kurse bis ' + date.format(new Date(data.end)) :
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
        const entry = bars[0][2];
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
    const ctx = canvas.getContext('2d');
    ctx.scale(density, density);

    let minimum = 0, maximum = 1, days = 1;
    for (const {values} of data.series) {
      minimum = Math.min(minimum, ...values);
      maximum = Math.max(maximum, ...values);
      days = Math.max(days, values.length - 1);
    }
    for (const {price} of visibleExits) {
      minimum = Math.min(minimum, price + 1);
      maximum = Math.max(maximum, price + 1);
    }
    const stop = stopInput.valueAsNumber, time = timeInput.valueAsNumber;
    const validStop = Number.isFinite(stop);
    const validTime = Number.isSafeInteger(time) && time >= 1;
    if (validStop) {
      minimum = Math.min(minimum, stop + 1);
      maximum = Math.max(maximum, stop + 1);
    }
    if (validTime) days = Math.max(days, time);

    const left = width < 560 ? 78 : 148;
    const right = width - 20;
    const top = 36, bottom = height - 50;
    const x = day => left + day * (right - left) / days;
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
    const step = Math.ceil(days / (tickCount * tickUnit)) * tickUnit;
    for (let day = 0; day <= days; day += step) {
      grid(x(day), bottom, x(day), bottom + 5, '#777');
      ctx.fillStyle = '#aaa';
      ctx.fillText(number.format(day), x(day), bottom + 16);
    }
    ctx.fillText('Handelstage seit JAC-Erkennung', (left + right) / 2, bottom + 34);

    const trace = ({values}) => {
      ctx.beginPath();
      ctx.moveTo(x(0), y(values[0]));
      for (let day = 1; day < values.length; day++) ctx.lineTo(x(day), y(values[day]));
      ctx.stroke();
    };
    for (const series of visibleSeries) {
      ctx.strokeStyle = series.neverAboveRangeHeight ? 'rgba(255, 151, 153, 0.32)' : 'rgba(222, 222, 222, 0.18)';
      trace(series);
    }

    const colors = getComputedStyle(canvas);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 4]);
    if (validStop) grid(left, y(stop + 1), right, y(stop + 1),
      colors.getPropertyValue('--stop-line').trim());
    if (validTime) grid(x(time), top, x(time), bottom,
      colors.getPropertyValue('--time-line').trim());

    ctx.setLineDash([]);
    if (hoveredExit) {
      ctx.strokeStyle = hoveredExit.series.neverAboveRangeHeight ? '#ffafb0' : '#fff';
      ctx.lineWidth = 1.8;
      trace(hoveredExit.series);
      const {day, price, series} = hoveredExit;
      ctx.lineWidth = 1;
      grid(x(day), y(series.values[day]), x(day), y(price + 1), '#fff');
    }

    exitMarkers = visibleExits.map(exit => ({exit, x: x(exit.day), y: y(exit.price + 1)}));
    ctx.fillStyle = '#fff';
    for (const marker of exitMarkers) {
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, marker.exit === hoveredExit ? 3.5 : 1.8, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  function highlightExit(exit) {
    if (hoveredExit === exit) return;
    hoveredExit = exit;
    const symbol = exit?.series.symbol;
    const name = data.names?.[symbol];
    exitName.textContent = name ? name + ' · ' + symbol : symbol || '';
    canvas.style.cursor = exit ? 'pointer' : '';
    draw();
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
  async function show() {
    if (data) return draw();
    if (request) return request;
    status.textContent = 'Kursverläufe werden geladen …';
    request = fetch('data/markup.json?v=r4', {cache: 'no-cache'})
      .then(response => {
        if (!response.ok) throw new Error('Markup data unavailable');
        return response.json();
      })
      .then(result => {
        for (const series of result.series) {
          series.values = smoothCloses(series.bars, result.smoothingDays);
          series.neverAboveRangeHeight = !series.bars.some(([, , , high]) => high > 1);
        }
        data = result;
        figure.hidden = false;
        update();
      })
      .catch(() => { status.textContent = 'Kursverläufe konnten nicht geladen werden.'; })
      .finally(() => { request = null; });
    return request;
  }

  window.HolyStocksMarkup = {show};
})();
