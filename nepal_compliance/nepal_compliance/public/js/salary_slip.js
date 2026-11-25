/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Salary Slip client script: Nepal tax breakdown + recalculation button.
 */

frappe.ui.form.on("Salary Slip", {
	refresh: function (frm) {
		_render_breakdown(frm);
		if (frm.doc.docstatus === 0) {
			frm.add_custom_button(
				__("Recalculate Nepal Tax"),
				function () {
					frappe.call({
						method: "nepal_compliance.api.recalc_slip_tax",
						args: { name: frm.doc.name },
						callback: function (r) {
							if (r.message) {
								frm.reload_doc();
								frappe.msgprint(
									(r.message.note || __("Tax recalculated")) +
										"<br><b>TDS: NPR " +
										(r.message.tds || 0).toLocaleString() +
										"</b>"
								);
							}
						},
					});
				},
				__("Nepal Compliance")
			);
		}
	},
});

function _render_breakdown(frm) {
	const raw = frm.doc.custom_tax_breakdown;
	if (!raw) return;
	let data;
	try {
		data = JSON.parse(raw);
	} catch (e) {
		return;
	}
	if (!data || !data.slabs) return;
	let html =
		'<div class="nepal-tax-breakdown"><h5>' +
		__("Nepal Tax Computation") +
		" - FY " +
		(data.fy || "") +
		" (" +
		__(data.filing_status || "") +
		")</h5><table class='table table-bordered'><tr><th>" +
		__("Slab Portion (NPR)") +
		"</th><th>" +
		__("Rate") +
		"</th><th>" +
		__("Tax (NPR)") +
		"</th></tr>";
	(data.slabs || []).forEach(function (s) {
		html +=
			"<tr><td>" +
			(s.portion || 0).toLocaleString() +
			"</td><td>" +
			Math.round((s.rate || 0) * 100) +
			"%</td><td>" +
			(s.tax || 0).toLocaleString() +
			"</td></tr>";
	});
	html +=
		"</table><p>" +
		__("Projected annual taxable") +
		": <b>NPR " +
		(data.projected_annual_taxable || 0).toLocaleString() +
		"</b> | " +
		__("Annual tax") +
		": <b>NPR " +
		(data.annual_tax || 0).toLocaleString() +
		"</b> | " +
		__("Monthly") +
		": <b>NPR " +
		(data.monthly_tax || 0).toLocaleString() +
		"</b></p></div>";
	frm.dashboard.set_headline("");
	const $wrapper = frm.layout.wrapper;
	$wrapper.find(".nepal-tax-breakdown").remove();
	$wrapper.find(".form-layout").first().before(html);
}
