/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Purchase Invoice client script: BS date banner.
 */

frappe.ui.form.on("Purchase Invoice", {
	refresh: function (frm) {
		_bs_banner(frm);
	},
	posting_date: function (frm) {
		_bs_banner(frm);
	},
	before_cancel: function (frm) {
		return new Promise(function (resolve, reject) {
			frappe.prompt(
				[
					{
						fieldname: "reason",
						fieldtype: "Small Text",
						label: __("Cancellation Reason (kept for the audit trail)"),
						reqd: 1,
					},
				],
				function (values) {
					frm.set_value("custom_cancellation_reason", values.reason);
					resolve();
				},
				__("Cancel Purchase Invoice"),
				__("Proceed")
			);
		});
	},
});

function _bs_banner(frm) {
	if (!frm.doc.posting_date || !window.NepaliDateBS) return;
	const bs = window.NepaliDateBS.adToBs(frm.doc.posting_date);
	frm.dashboard.set_headline(
		__("Bikram Sambat") +
			": <b>" +
			window.NepaliDateBS.format(bs, "%d %B %Y") +
			"</b>"
	);
}
