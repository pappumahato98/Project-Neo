/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Leave Allocation client script: working-day based accrual preview.
 */

frappe.ui.form.on("Leave Allocation", {
	refresh: function (frm) {
		if (frm.doc.__islocal || frm.doc.custom_generated_from_working_days) {
			frm.add_custom_button(
				__("Calculate from Working Days"),
				function () {
					frappe.call({
						method: "nepal_compliance.api.preview_leave_entitlement",
						args: {
							employee: frm.doc.employee,
							leave_type: frm.doc.leave_type,
						},
						callback: function (r) {
							if (!r.message) return;
							const d = r.message;
							frm.set_value("new_leaves_allocated", d.entitlement);
							frappe.msgprint(
								__("Worked days in the last BS month") +
									": <b>" +
									d.worked_days +
									"</b><br>" +
									__("Accrued leave (Labour Act 2074)") +
									": <b>" +
									d.entitlement +
									" " +
									__(d.leave_type) +
									"</b>"
							);
						},
					});
				},
				__("Nepal Compliance")
			);
		}
	},
});
