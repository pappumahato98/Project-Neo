/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Bikram Sambat date converter (client-side mirror of utils/nepali_date.py).
 *
 * Data comes from nepali_calendar_data.js (window.NEPAL_BS_CALENDAR) with
 * epoch 1975-01-01 BS == 1918-04-13 AD (UTC).
 */
window.NepaliDateBS = (function () {
	"use strict";

	const CAL = window.NEPAL_BS_CALENDAR;
	const EPOCH = window.NEPAL_BS_EPOCH;
	const MONTHS_EN = window.NEPAL_BS_MONTHS_EN;
	const MONTHS_NP = window.NEPAL_BS_MONTHS_NP;
	const MIN_YEAR = window.NEPAL_BS_MIN_YEAR;
	const MAX_YEAR = window.NEPAL_BS_MAX_YEAR;

	const YEAR_START = (function () {
		const starts = {};
		let od = 0;
		for (let y = MIN_YEAR; y <= MAX_YEAR; y++) {
			starts[y] = od;
			od += CAL[y].reduce((a, b) => a + b, 0);
		}
		return starts;
	})();

	const MAX_ORDINAL = (function () {
		const y = MAX_YEAR;
		return YEAR_START[y] + CAL[y].slice(0, 11).reduce((a, b) => a + b, 0) + CAL[y][11] - 1;
	})();

	function daysInMonth(year, month) {
		if (!CAL[year]) throw new Error("BS year " + year + " outside " + MIN_YEAR + "-" + MAX_YEAR);
		if (month < 1 || month > 12) throw new Error("BS month must be 1-12");
		return CAL[year][month - 1];
	}

	function validate(year, month, day) {
		const dim = daysInMonth(year, month);
		if (day < 1 || day > dim) {
			throw new Error("BS day must be 1-" + dim + " for " + year + "-" + pad(month));
		}
	}

	function bsToOrdinal(year, month, day) {
		validate(year, month, day);
		let od = YEAR_START[year];
		for (let m = 1; m < month; m++) od += CAL[year][m - 1];
		return od + day - 1;
	}

	function ordinalToBs(ordinal) {
		if (ordinal < 0 || ordinal > MAX_ORDINAL) throw new Error("BS ordinal outside range");
		let year = MAX_YEAR;
		for (let y = MIN_YEAR; y <= MAX_YEAR; y++) {
			if (YEAR_START[y] <= ordinal) year = y;
			else break;
		}
		let rem = ordinal - YEAR_START[year];
		let month = 1;
		while (rem >= CAL[year][month - 1]) {
			rem -= CAL[year][month - 1];
			month += 1;
		}
		return [year, month, rem + 1];
	}

	// AD helpers: use pure day arithmetic on UTC ms to avoid TZ drift
	const EPOCH_MS = EPOCH.adMs;
	const MS_PER_DAY = 86400000;

	function adToBs(ad) {
		// ad: Date (local) or "YYYY-MM-DD"
		let iso;
		if (ad instanceof Date) {
			iso = ad.getFullYear() + "-" + pad(ad.getMonth() + 1) + "-" + pad(ad.getDate());
		} else {
			iso = String(ad).slice(0, 10);
		}
		const ms = Date.UTC(
			parseInt(iso.slice(0, 4), 10),
			parseInt(iso.slice(5, 7), 10) - 1,
			parseInt(iso.slice(8, 10), 10)
		);
		const ordinal = Math.round((ms - EPOCH_MS) / MS_PER_DAY);
		const parts = ordinalToBs(ordinal);
		return { year: parts[0], month: parts[1], day: parts[2] };
	}

	function bsToAd(year, month, day) {
		const ordinal = bsToOrdinal(year, month, day);
		const d = new Date(EPOCH_MS + ordinal * MS_PER_DAY);
		return (
			d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate())
		);
	}

	function pad(n) {
		return n < 10 ? "0" + n : String(n);
	}

	function format(bs, fmt) {
		fmt = fmt || "%Y-%m-%d";
		return fmt
			.replace("%Y", String(bs.year))
			.replace("%m", pad(bs.month))
			.replace("%d", pad(bs.day))
			.replace("%B", MONTHS_EN[bs.month - 1] || "")
			.replace("%b", (MONTHS_EN[bs.month - 1] || "").slice(0, 3));
	}

	function parse(value) {
		const s = String(value || "").trim();
		let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
		if (!m) m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
		if (!m) throw new Error("Invalid BS date: " + value);
		const y = parseInt(m[1], 10);
		const mo = parseInt(m[2], 10);
		const d = parseInt(m[3], 10);
		validate(y, mo, d);
		return { year: y, month: mo, day: d };
	}

	function fyLabel(bs) {
		const startYear = bs.month >= 4 ? bs.year : bs.year - 1;
		return startYear + "/" + pad((startYear + 1) % 100);
	}

	return {
		adToBs: adToBs,
		bsToAd: bsToAd,
		daysInMonth: daysInMonth,
		format: format,
		parse: parse,
		fyLabel: fyLabel,
		monthsEn: MONTHS_EN,
		monthsNp: MONTHS_NP,
		minYear: MIN_YEAR,
		maxYear: MAX_YEAR,
	};
})();
