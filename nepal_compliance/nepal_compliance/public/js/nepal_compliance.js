/*
 * SPDX-License-Identifier: GPL-3.0-or-later
 * Global helpers for Nepal Compliance.
 */

frappe.provide("nepal_compliance");

nepal_compliance.showBsToday = function () {
	frappe.call({
		method: "nepal_compliance.api.today_bs",
		callback: function (r) {
			if (r.message) {
				const d = r.message;
				frappe.msgprint(
					__("Today (Bikram Sambat)") +
						": <b>" +
						d.bs_formatted +
						"</b> (" +
						d.bs +
						")<br>" +
						__("Fiscal Year") +
						": <b>" +
						d.fy +
						"</b> | AD: " +
						d.ad
				);
			}
		},
	});
};

// "Today in BS" link in the sidebar
$(document).on("app_ready", function () {
	setTimeout(function () {
		const $el = $(".navbar-right, .navbar .nav").first();
		if ($el.length) {
			$el.append(
				'<li class="nav-item dropdown">' +
					'<a class="nav-link nepal-bs-today" href="#" onclick="nepal_compliance.showBsToday(); return false;">' +
					__("Today in BS") +
					"</a></li>"
			);
		}
	}, 1000);
});
