/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Employee client script: auto-fill BS date mirrors (DOB / joining / probation).
 */

frappe.ui.form.on("Employee", {
	refresh: function (frm) {
		_sync_bs_fields(frm);
	},
	date_of_birth: function (frm) {
		_sync_bs_fields(frm);
	},
	date_of_joining: function (frm) {
		_sync_bs_fields(frm);
	},
	contract_end_date: function (frm) {
		_sync_bs_fields(frm);
	},
});

function _sync_bs_fields(frm) {
	if (!window.NepaliDateBS) return;
	const setBs = function (adValue, fieldname) {
		if (!adValue) {
			frm.set_value(fieldname, "");
			return;
		}
		try {
			const bs = window.NepaliDateBS.adToBs(adValue);
			frm.set_value(
				fieldname,
				window.NepaliDateBS.format(bs, "%Y-%m-%d")
			);
		} catch (e) {
			/* leave as is */
		}
	};
	setBs(frm.doc.date_of_birth, "custom_nepali_dob");
	setBs(frm.doc.date_of_joining, "custom_date_of_joining_bs");
	setBs(frm.doc.contract_end_date, "custom_probation_end_bs");
}
