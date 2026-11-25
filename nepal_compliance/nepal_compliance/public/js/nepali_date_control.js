/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Nepali date UX for Frappe Desk:
 *  - every Date/DateTime control renders a BS hint under the input
 *  - a "BS" toggle lets users type Bikram Sambat dates directly
 *  - list views show the BS date next to the Gregorian one (when enabled)
 */
frappe.provide("nepal_compliance.ui");

(function () {
	"use strict";

	function settings() {
		return (frappe.boot && frappe.boot.nepal_compliance) || {};
	}

	function bsHint(adValue, fmt) {
		if (!adValue || !window.NepaliDateBS) return "";
		try {
			const bs = window.NepaliDateBS.adToBs(adValue);
			return window.NepaliDateBS.format(bs, fmt || "%Y-%m-%d");
		} catch (e) {
			return "";
		}
	}

	function renderHint($input, adValue) {
		if (!settings().show_bs_hints) return;
		const hint = bsHint(adValue, settings().bs_date_format);
		let $hint = $input.closest(".frappe-control").find(".nepal-bs-hint");
		if (!hint) {
			$hint.remove();
			return;
		}
		if (!$hint.length) {
			$hint = $('<div class="nepal-bs-hint text-muted small"></div>').insertAfter(
				$input.closest(".frappe-control").find(".control-input")
			);
		}
		$hint.text("BS: " + hint).show();
	}

	function setupBsToggle(control) {
		if (!settings().show_bs_hints) return;
		const $wrapper = control.$wrapper;
		if ($wrapper.find(".nepal-bs-toggle").length) return;
		const $btn = $(
			'<button type="button" class="nepal-bs-toggle btn btn-xs btn-secondary" title="' +
				__("Enter date in Bikram Sambat") +
				'">BS</button>'
		);
		$btn.on("click", function () {
			frappe.prompt(
				[
					{
						fieldname: "bs_date",
						fieldtype: "Data",
						label: __("Date (Bikram Sambat, e.g. 2082-04-15)"),
						reqd: 1,
					},
				],
				function (values) {
					try {
						const bs = window.NepaliDateBS.parse(values.bs_date);
						const ad = window.NepaliDateBS.bsToAd(bs.year, bs.month, bs.day);
						control.set_value(ad);
					} catch (e) {
						frappe.msgprint(__("Invalid BS date") + ": " + e.message);
					}
				},
				__("Set Date in Bikram Sambat")
			);
		});
		$wrapper.find(".control-input").first().append($btn);
	}

	// --- patch Date / DateTime controls -------------------------------------
	function patchControl(name) {
		const cls = frappe.ui.form[name];
		if (!cls) return;
		const originalSetInput = cls.prototype.set_input;
		cls.prototype.set_input = function (value) {
			originalSetInput.apply(this, arguments);
			if (this.$input) {
				renderHint(this.$input, value);
			}
		};
		const originalRefresh = cls.prototype.refresh;
		cls.prototype.refresh = function () {
			originalRefresh.apply(this, arguments);
			if (this.$input && this.df) {
				renderHint(this.$input, this.get_value ? this.get_value() : this.value);
				setupBsToggle(this);
			}
		};
	}

	if (frappe.ui.form && frappe.ui.form.ControlDate) {
		patchControl("ControlDate");
		patchControl("ControlDatetime");
	}

	// --- list view BS dates ---------------------------------------------------
	function patchFormatters() {
		if (!settings().show_bs_in_lists) return;
		const original = frappe.form.formatters.Date;
		if (!original || original.__nepal_patched) return;
		const patched = function (value, df, options) {
			const base = original.call(this, value, df, options);
			if (!value) return base;
			const hint = bsHint(value);
			if (!hint) return base;
			return (
				'<span class="nepal-list-date">' +
				base +
				' <span class="text-muted small">(' +
				hint +
				" BS)</span></span>"
			);
		};
		patched.__nepal_patched = true;
		frappe.form.formatters.Date = patched;
	}

	$(document).on("app_ready", function () {
		patchFormatters();
	});
	if (frappe.boot) {
		patchFormatters();
	}

	nepal_compliance.ui.bsHint = bsHint;
	nepal_compliance.ui.bsDateFor = function (adValue, fmt) {
		return bsHint(adValue, fmt);
	};
})();
