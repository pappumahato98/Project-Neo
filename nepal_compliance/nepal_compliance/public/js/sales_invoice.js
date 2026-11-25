/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Sales Invoice client script: BS dates, cancellation reason, CBMS status,
 * print copy counter.
 */

frappe.ui.form.on("Sales Invoice", {
	refresh: function (frm) {
		_show_bs_banner(frm);
		_show_cbms_badge(frm);
		_show_print_count(frm);
	},

	posting_date: function (frm) {
		_show_bs_banner(frm);
	},

	before_cancel: function (frm) {
		return new Promise(function (resolve, reject) {
			const d = frappe.prompt(
				[
					{
						fieldname: "reason",
						fieldtype: "Small Text",
						label: __("Cancellation Reason (required by IRD audit trail)"),
						reqd: 1,
					},
				],
				function (values) {
					frm.set_value("custom_cancellation_reason", values.reason);
					resolve();
				},
				__("Cancel Invoice"),
				__("Proceed")
			);
			d.onhide = function () {
				if (!frm.doc.custom_cancellation_reason) {
					reject(__("Cancellation reason is mandatory"));
				}
			};
		});
	},
});

function _show_bs_banner(frm) {
	if (!frm.doc.posting_date || !window.NepaliDateBS) return;
	const bs = window.NepaliDateBS.adToBs(frm.doc.posting_date);
	const fy = window.NepaliDateBS.fyLabel(bs);
	frm.dashboard.set_headline(
		__("Bikram Sambat") +
			": <b>" +
			window.NepaliDateBS.format(bs, "%d %B %Y") +
			"</b> (" +
			bs.year +
			"-" +
			String(bs.month).padStart(2, "0") +
			"-" +
			String(bs.day).padStart(2, "0") +
			") | " +
			__("Fiscal Year") +
			": " +
			fy
	);
}

function _show_cbms_badge(frm) {
	const status = frm.doc.custom_cbms_status;
	if (!status) return;
	const colors = {
		Synced: "green",
		Queued: "orange",
		Failed: "red",
		"Not Synced": "gray",
	};
	frm.dashboard.add_comment(
		__("IRD CBMS Status") + ": <b>" + status + "</b>",
		colors[status] || "gray",
		true
	);
}

function _show_print_count(frm) {
	const count = frm.doc.custom_print_count || 0;
	if (count > 0) {
		frm.dashboard.add_comment(
			__("Printed") + " " + count + "x - " + __("next print will be stamped") +
				' "' +
				__("Copy {0} of Original", [count + 1]) +
				'"',
			"blue",
			true
		);
	}
}
