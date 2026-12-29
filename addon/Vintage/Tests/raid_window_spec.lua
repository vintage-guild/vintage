-- Import and export from the raid window, on the fake client with the whole TOC: the group the
-- game reports, the executor saving each step, and what the Roster and Export tabs show.
local Host = dofile("Tests/support/wow.lua")
local Load = dofile("Tests/support/load.lua")
local fixtures = dofile("Tests/fixtures/bridge_fixtures.lua").fixtures

local IMPORT = fixtures["raid-import.v1"].encoded

--- List text without its inline color escapes.
local function plain(text)
	return (text:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""))
end

--- A list's items as plain text, headers marked with "#".
local function lines(items)
	local out = {}
	for index, item in ipairs(items) do
		out[index] = (item.isHeader and "# " or "") .. plain(item.text)
	end
	return out
end

local function start()
	local host = Host.New()
	_G.VintageDB = nil
	local ns = Load.toc()
	host:Login()
	host:TakePrinted()
	return host, ns
end

--- A raid of the given members, as GetRaidRosterInfo reports them.
---@param roster table[] { name, group, class, online }
local function inRaid(roster)
	_G.IsInRaid = function()
		return true
	end
	_G.GetNumGroupMembers = function()
		return #roster
	end
	_G.GetRaidRosterInfo = function(index)
		local m = roster[index]
		return m.name, 0, m.group, 60, m.class, m.class, "Molten Core", m.online
	end
end

--- The player (Aeryn) plus these party units.
---@param party table[] { name, realm, class, online }
local function inParty(party)
	_G.IsInRaid = function()
		return false
	end
	_G.GetNumSubgroupMembers = function()
		return #party
	end
	local player = { name = "Aeryn", class = "WARRIOR", online = true }
	local function unitOf(unit)
		if unit == "player" then
			return player
		end
		return party[tonumber(unit:match("^party(%d+)$"))]
	end
	_G.UnitName = function(unit)
		local m = unitOf(unit)
		return m.name, m.realm
	end
	_G.UnitClass = function(unit)
		local m = unitOf(unit)
		return m.class, m.class
	end
	_G.UnitIsConnected = function(unit)
		return unitOf(unit).online
	end
end

describe("Context:BuildGroupSnapshot", function()
	it("reads the raid roster: realm names as given, classes as the game names them", function()
		local _, ns = start()
		inRaid({
			{ name = "Aeryn", group = 1, class = "WARRIOR", online = true },
			{ name = "Doran-Stonemaul", group = 2, class = "ROGUE", online = nil },
			{ name = "Vyra-Area52", group = 2, class = "EVOKER", online = true },
		})
		local members, hidden = ns.Context:BuildGroupSnapshot()
		assert.are.equal(0, hidden)
		assert.are.same({
			{ name = "Aeryn", group = 1, class = "warrior", online = true, index = 1 },
			{ name = "Doran-Stonemaul", group = 2, class = "rogue", online = false, index = 2 },
			{ name = "Vyra-Area52", group = 2, class = "evoker", online = true, index = 3 },
		}, members)
	end)

	it("reads a party, joining another realm to the name without its spaces", function()
		local _, ns = start()
		inParty({ { name = "Brann", realm = "Area 52", class = "PRIEST", online = true } })
		local members = ns.Context:BuildGroupSnapshot()
		assert.are.same({
			{ name = "Aeryn", group = 1, class = "warrior", online = true },
			{ name = "Brann-Area52", group = 1, class = "priest", online = true },
		}, members)
	end)

	it("counts members whose names the game kept secret, and leaves them out", function()
		local host, ns = start()
		inRaid({
			{ name = "Aeryn", group = 1, class = "WARRIOR", online = true },
			{ name = host:Secret(), group = 1, class = "MAGE", online = true },
		})
		local members, hidden = ns.Context:BuildGroupSnapshot()
		assert.are.equal(1, #members)
		assert.are.equal(1, hidden)
	end)

	it("counts a member the client hasn't loaded yet (Unknown) instead of listing them", function()
		local _, ns = start()
		_G.UNKNOWNOBJECT = "Unknown"
		inParty({ { name = "Unknown", class = "PRIEST", online = true } })
		local members, hidden = ns.Context:BuildGroupSnapshot()
		assert.are.same({ "Aeryn" }, { members[1].name, members[2] and members[2].name })
		assert.are.equal(1, hidden)
	end)
end)

describe("The raid actions through the executor", function()
	it("imports, snapshots, and exports, saving the session at each step", function()
		local _, ns = start()
		inParty({ { name = "Brann", class = "PRIEST", online = true } })
		local imported = ns.Executor:Execute("raid-import", { text = IMPORT })
		assert.is_true(imported.success)
		assert.are.equal("imported", ns.db.char.session.state)

		local status = ns.Executor:Execute("raid-status")
		assert.are.equal("Molten Core — week 1: 2 of 5 in the group", status.reasoning)

		local snapshot = ns.Executor:Execute("attendance-snapshot")
		assert.are.equal("Snapshot 1: 2 people", snapshot.reasoning)
		assert.are.equal(1, #ns.db.char.session.attendance)

		local exported = ns.Executor:Execute("raid-export")
		assert.is_true(exported.success)
		assert.are.equal("exported", ns.db.char.session.state)
		local decoded = ns.BridgeCodec:DecodeKind(exported.data.exportString, "raid-export")
		assert.are.equal("evt_mc_0001", decoded.data.eventId)
		assert.are.equal("Aeryn", decoded.data.exporter)
		assert.are.equal(C_AddOns.GetAddOnMetadata("Vintage", "Version"), decoded.data.addonVersion)
	end)

	it("exports the loot council's awards from RCLootCouncil's history when it is loaded", function()
		local host, ns = start()
		inParty({ { name = "Brann", class = "PRIEST", online = true } })
		ns.Executor:Execute("attendance-snapshot")
		local at = host.clock + 60
		_G.RCLootCouncil = {
			GetHistoryDB = function(self)
				assert.are.equal(_G.RCLootCouncil, self)
				return {
					Brann = {
						{
							lootWon = "|cffa335ee|Hitem:16800::::::::60:::::::::|h[Arcanist Boots]|h|r",
							id = string.format("%d-1", at),
							response = "Mainspec/Need",
							responseID = 1,
						},
					},
				}
			end,
		}
		host.clock = host.clock + 600
		local exported = ns.Executor:Execute("raid-export")
		_G.RCLootCouncil = nil
		assert.is_true(exported.success)
		assert.are.equal(1, exported.data.awards)
		local awards = ns.BridgeCodec:DecodeKind(exported.data.exportString, "raid-export").data.awards
		assert.are.equal("Brann", awards[1].winner)
		assert.are.equal(16800, awards[1].itemId)
		assert.are.equal("rclc", awards[1].source)
	end)

	it("exports without awards when RCLootCouncil's history can't be read", function()
		local _, ns = start()
		inParty({})
		ns.Executor:Execute("attendance-snapshot")
		_G.RCLootCouncil = {
			GetHistoryDB = function()
				error("lootDB is nil")
			end,
		}
		local exported = ns.Executor:Execute("raid-export")
		_G.RCLootCouncil = nil
		assert.is_true(exported.success)
		assert.are.equal(0, exported.data.awards)
	end)

	it("says how many the game hid when it takes a snapshot", function()
		local host, ns = start()
		inRaid({
			{ name = "Aeryn", group = 1, class = "WARRIOR", online = true },
			{ name = host:Secret(), group = 1, class = "MAGE", online = true },
		})
		assert.are.equal(
			"Snapshot 1: 1 person (1 hidden by the game)",
			ns.Executor:Execute("attendance-snapshot").reasoning
		)
	end)
end)

describe("The Roster tab", function()
	local host, ns, window

	before_each(function()
		host, ns = start()
		inParty({ { name = "Doran", realm = "Stonemaul", class = "ROGUE", online = true } })
		window = ns.RaidWindow
		window:Show()
	end)

	it("points to the About tab until there is a raid", function()
		local empty = window.pages.roster.empty
		assert.is_true(empty:IsShown())
		assert.are.equal("What Vintage does", empty.aboutButton:GetText())
		empty.aboutButton.hooks.onClick()
		assert.are.same({ ns.Options.categoryId }, host.openedCategories)
		assert.are.equal("about", LibStub("AceConfigDialog-3.0"):GetStatusTable("Vintage").groups.selected)
	end)

	it("has room for the whole About label", function()
		-- The fake client measures 6px a character; the game's font runs wider, and at 136px
		-- the label was cut to "What Vintage do...". Budget 7px a character inside the padding.
		local button = window.pages.roster.empty.aboutButton
		local pad = button:GetPadding()
		local room = button:GetWidth() - pad.left - pad.right
		assert.is_true(#button:GetText() * 7 <= room, "label needs " .. #button:GetText() * 7 .. "px, has " .. room)
	end)

	it("imports a pasted string and lists who is in the group", function()
		window.importButton.hooks.onClick()
		assert.is_true(window.paste:IsShown())
		assert.is_false(window.pages.roster.list:IsShown())
		-- Only the paste area's own Import shows, so a press can't clear the paste.
		assert.is_false(window.importButton:IsShown())

		local result = window:SubmitImport(IMPORT)
		assert.is_true(result.success)
		assert.is_false(window.paste:IsShown())
		assert.is_true(window.importButton:IsShown())
		assert.is_true(window.pages.roster.list:IsShown())
		assert.is_false(window.pages.roster.empty:IsShown())
		-- The header: the raid's name, and what just happened under it.
		assert.are.equal("Molten Core — week 1", window:GetTitleText())
		assert.are.equal("Imported Molten Core — week 1: 5 characters", window:GetStatusText())
		-- By role, each with how many are in your group.
		assert.are.same({
			"# Tanks  1 / 1 in group",
			"Aeryn  ·  Warrior  ·  Group 1  ·  In group",
			"# Healers  0 / 2 in group",
			"Brann  ·  Priest  ·  Group 1  ·  Not in group",
			"Élowen  ·  Druid  ·  Group 2  ·  Not in group",
			"# Melee  1 / 1 in group",
			"Doran-Stonemaul  ·  Rogue  ·  Group 1  ·  In group",
			"# Ranged  0 / 1 in group",
			"Cyra  ·  Mage  ·  Group 2  ·  Not in group",
		}, lines(window.rosterItems))
		assert.are.equal("warrior", window.rosterItems[2].class)
		-- Gold for Import only while there is no raid.
		assert.are.equal("Import again", window.importButton:GetText())
		assert.is_nil(window.importButton.config.variant)
		assert.are.same({}, host.errors)
	end)

	it("says why a pasted string was refused, and keeps the paste area open", function()
		window:BeginImport()
		window:SubmitImport("great raid everyone")
		assert.is_true(window.paste:IsShown())
		assert.matches("^The string does not start with !VIN:%. ", window:GetStatusText())
	end)

	it("asks before replacing a raid, then replaces it on the second press", function()
		window:SubmitImport(IMPORT)
		window:BeginImport()
		local asked = window:SubmitImport(IMPORT)
		assert.are.equal("CONFIRM_REQUIRED", asked.error.code)
		assert.are.equal("Replace the raid", window.submitButton:GetText())
		assert.matches("^Importing replaces", window:GetStatusText())
		assert.is_true(window:SubmitImport(IMPORT).success)
		assert.are.equal("Import", window.submitButton:GetText())
	end)

	it("cancels without importing", function()
		window:BeginImport()
		window:CancelImport()
		assert.is_false(window.paste:IsShown())
		assert.is_true(window.pages.roster.empty:IsShown())
		assert.are.equal("idle", ns.db.char.session.state)
	end)

	it("updates who is in the group when the group changes", function()
		window:SubmitImport(IMPORT)
		inParty({ { name = "Brann", class = "PRIEST", online = true } })
		host:Fire("GROUP_ROSTER_UPDATE")
		assert.are.equal("Brann  ·  Priest  ·  Group 1  ·  In group", plain(window.rosterItems[4].text))
		-- With no message showing, the line under the raid's name counts them.
		window.message = nil
		window:RefreshHeader()
		assert.are.equal("Imported  ·  5 characters  ·  2 in your group", window:GetStatusText())
	end)

	it("makes Import the gold, primary action until there is a raid", function()
		assert.are.equal("primary", window.importButton.config.variant)
		assert.are.equal("", window:GetTitleText())
	end)

	it("opens the paste area from any tab, says what to paste, and lands on the roster", function()
		window.tabs:Select("loot")
		window.importButton.hooks.onClick()
		assert.is_true(window.paste:IsShown())
		assert.is_false(window.pages.loot:IsShown())
		assert.are.equal(
			"Paste the guild's import string (it starts with !VIN:), then press Import.",
			window:GetStatusText()
		)
		window:SubmitImport(IMPORT)
		assert.are.equal("roster", window.selected)
		assert.is_true(window.pages.roster:IsShown())
	end)

	it("puts the paste away when another tab is picked", function()
		window:BeginImport()
		window.tabs:Select("export")
		assert.is_false(window.paste:IsShown())
		assert.is_true(window.pages.export:IsShown())
		assert.are.equal("", window:GetStatusText())
	end)
end)

describe("The Groups and Loot tabs", function()
	local ns, window

	before_each(function()
		_, ns = start()
		inParty({ { name = "Doran", realm = "Stonemaul", class = "ROGUE", online = true } })
		window = ns.RaidWindow
		window:Show()
	end)

	it("say what an import would show before there is one", function()
		assert.is_true(window.pages.groups.empty:IsShown())
		assert.are.equal(
			"Import the guild's string to see the groups it plans.",
			window.pages.groups.empty.subtitleText:GetText()
		)
		assert.are.equal("Drops are recorded here during the raid.", window.pages.loot.empty.subtitleText:GetText())
	end)

	it("show the groups the import plans, and its loot plan", function()
		window:SubmitImport(IMPORT)
		assert.is_true(window.pages.groups.list:IsShown())
		assert.are.same({
			"# Group 1  2 / 3 in group",
			"Aeryn  ·  Warrior  ·  Tank  ·  In group",
			"Brann  ·  Priest  ·  Healer  ·  Not in group",
			"Doran-Stonemaul  ·  Rogue  ·  Melee  ·  In group",
			"# Group 2  0 / 2 in group",
			"Cyra  ·  Mage  ·  Ranged  ·  Not in group",
			"Élowen  ·  Druid  ·  Healer  ·  Not in group",
		}, lines(window.groupItems))
		-- The loot plan as label and value, above the empty state.
		assert.are.same({
			{ "Loot method", "Master loot" },
			{ "Threshold", "Epic or better" },
			{ "Priority lists", "2 items" },
		}, window.lootPlan)
		assert.is_true(window.pages.loot.plan:IsShown())
	end)
end)

describe("The Export tab", function()
	local host, ns, window

	before_each(function()
		host, ns = start()
		inParty({})
		window = ns.RaidWindow
		window:Show()
		window.tabs.config.onChange("export")
	end)

	it("asks for a snapshot before it makes a string", function()
		assert.is_true(window.pages.export.empty:IsShown())
		local result = window:MakeExport()
		assert.are.equal("NOTHING_TO_EXPORT", result.error.code)
		assert.are.equal("No attendance recorded yet. Take a snapshot first", window:GetStatusText())
		assert.is_false(window.pages.export.exportBox:IsShown())
	end)

	it("takes a snapshot, then shows the export string ready to copy", function()
		window:TakeSnapshot()
		assert.are.equal("Snapshot 1: 1 person", window:GetStatusText())
		assert.are.equal("Snapshots: 1  ·  Drops: 0", window.pages.export.summary:GetText())
		assert.is_false(window.pages.export.empty:IsShown())

		local result = window:MakeExport()
		assert.is_true(result.success)
		local box = window.pages.export.exportBox
		assert.is_true(box:IsShown())
		assert.are.equal(result.data.exportString, box:GetText())
		assert.matches("^!VIN:1!", box:GetText())
		assert.matches("^Exported 1 snapshot and 0 drops", window:GetStatusText())
		assert.are.same({}, host.errors)
	end)

	local warning = "Export created with 100 snapshots. The current group could not be added because the snapshot limit was reached."

	local function fullRaid()
		local attendance = ns.db.char.session.attendance
		for i = 1, 100 do
			attendance[i] = {
				at = 1793060000 + i,
				label = "boss",
				members = { { name = "Aeryn", group = 1, class = "warrior", online = true } },
			}
		end
		inRaid({ { name = "Brann", group = 1, class = "PRIEST", online = true } })
	end

	it("shows the snapshot limit warning with the copyable string", function()
		fullRaid()
		local singleLineHeight = window.header:GetHeight()
		-- The fake client does not measure wrapped text. Simulate a two-line warning.
		function window.status:GetStringHeight()
			return self:GetText() == warning and 28 or 14
		end
		local result = window:MakeExport()
		assert.is_true(result.success)
		assert.are.equal(warning, window:GetStatusText())
		assert.are.equal(singleLineHeight + 14, window.header:GetHeight())
		assert.is_true(window.pages.export.exportBox:IsShown())
		assert.are.equal(result.data.exportString, window.pages.export.exportBox:GetText())
	end)

	it("/vintage export prints the warning and opens the string for copying", function()
		fullRaid()
		window:Hide()
		assert.is_true(host:Slash("/vintage export"))
		assert.is_truthy(host:TakePrinted():find(warning, 1, true))
		assert.is_true(window:IsShown())
		assert.is_true(window.pages.export:IsShown())
		assert.matches("^!VIN:1!", window.pages.export.exportBox:GetText())
		assert.are.equal(warning, window:GetStatusText())
	end)

	it("shows the last export again when the window reopens", function()
		window:TakeSnapshot()
		local made = window:MakeExport().data.exportString
		window:Hide()
		window:Show()
		assert.are.equal(made, window.pages.export.exportBox:GetText())
		assert.are.equal("Raid without an import", window:GetTitleText())
		assert.are.equal("Exported  ·  1 snapshot", window:GetStatusText())
	end)

	it("hides an export once a later snapshot makes it out of date", function()
		window:TakeSnapshot()
		window:MakeExport()
		window:TakeSnapshot()
		assert.is_false(window.pages.export.exportBox:IsShown())
		assert.are.equal("Snapshots: 2  ·  Drops: 0", window.pages.export.summary:GetText())
		assert.is_nil(ns.db.char.session.lastExport)
	end)
end)

describe("The Export tab after a reload", function()
	it("shows the export the saved session kept", function()
		local host = Host.New()
		local session = {
			schemaVersion = 1,
			state = "exported",
			attendance = { { at = 1, label = "manual", members = {} } },
			loot = {},
			itemsSeen = {},
			lastExport = "!VIN:1!saved",
			lastExportAt = 1,
		}
		_G.VintageDB = { char = { ["Aeryn - Stonemaul"] = { schemaVersion = 1, session = session } } }
		local ns = Load.toc()
		host:Login()
		ns.RaidWindow:Show()
		assert.are.equal("!VIN:1!saved", ns.RaidWindow.pages.export.exportBox:GetText())
		assert.is_true(ns.RaidWindow.pages.export.exportBox:IsShown())
	end)
end)

describe("The Standby section", function()
	local BENCH_IMPORT = fixtures["raid-import-bench.v1"].encoded
	local STARTS_AT = 1793052000
	local host, ns, window

	before_each(function()
		host, ns = start()
		inParty({ { name = "Doran", realm = "Stonemaul", class = "ROGUE", online = true } })
		window = ns.RaidWindow
		window:Show()
		ns.Executor:Execute("raid-import", { text = BENCH_IMPORT })
	end)

	--- The rows from the Standby header on.
	local function standby()
		local all = lines(window.rosterItems)
		for index, line in ipairs(all) do
			if line:match("^# Standby") then
				return { unpack(all, index) }
			end
		end
		return {}
	end

	it("lists the bench after the roles, each with why they're on it", function()
		window:Refresh()
		assert.are.same({
			"# Standby  0 / 3 in group",
			"Fenna  ·  Paladin  ·  Healer  ·  Standby",
			"Garrick  ·  Hunter  ·  Ranged  ·  Queued",
			"Hollis-Stonemaul  ·  Warlock  ·  Ranged  ·  Benched",
		}, standby())
	end)

	it("says what the raid is short of once it has started, and nothing before", function()
		window:Refresh()
		assert.is_nil(window:GetStatusText():match("Short"))
		host.clock = STARTS_AT + 60
		window:Refresh()
		-- Aeryn and Doran are in; Brann and Élowen (healers) and Cyra (ranged) are not.
		assert.matches("Short 2 healers, 1 ranged$", window:GetStatusText())
	end)

	it("invites someone from the bench with the row's Invite", function()
		inParty({})
		_G.IsInGroup = function()
			return false
		end
		local invited = {}
		_G.C_PartyInfo = {
			InviteUnit = function(name)
				invited[#invited + 1] = name
			end,
		}
		window:InviteName("Fenna")
		assert.are.same({ "Fenna" }, invited)
		assert.are.equal("Inviting Fenna", window:GetStatusText())
	end)
end)

describe("Who stood by, on the Export tab", function()
	local BENCH_IMPORT = fixtures["raid-import-bench.v1"].encoded
	local ns, window

	before_each(function()
		local _
		_, ns = start()
		inParty({ { name = "Doran", realm = "Stonemaul", class = "ROGUE", online = true } })
		window = ns.RaidWindow
		window:Show()
		ns.Executor:Execute("raid-import", { text = BENCH_IMPORT })
		window:Refresh()
	end)

	local function exported()
		-- In a party the export takes no "end" snapshot, so take one.
		window:TakeSnapshot()
		local result = window:MakeExport()
		assert.is_true(result.success, result.error and result.error.message)
		return ns.BridgeCodec:DecodeKind(result.data.exportString, "raid-export").data
	end

	it("lists the bench, everyone ticked", function()
		assert.are.same({
			"# Stood by  3 stood by",
			"Fenna  ·  Standby  ·  Stood by",
			"Garrick  ·  Queued  ·  Stood by",
			"Hollis-Stonemaul  ·  Benched  ·  Stood by",
		}, lines(window.standbyItems))
		assert.is_true(window.pages.export.standbyList:IsShown())
	end)

	it("unticks someone with a click, and the export leaves them out", function()
		local list = window.pages.export.standbyList
		list:Select("stood:c_garrick")
		assert.are.equal("Garrick  ·  Queued  ·  Didn't stand by", plain(window.standbyItems[3].text))
		assert.are.equal("# Stood by  2 stood by", lines(window.standbyItems)[1])
		local names = {}
		for index, entry in ipairs(exported().standby) do
			names[index] = entry.name
		end
		assert.are.same({ "Fenna", "Hollis-Stonemaul" }, names)
		-- Clicking again ticks them back.
		list:Select("stood:c_garrick")
		assert.are.equal("Garrick  ·  Queued  ·  Stood by", plain(window.standbyItems[3].text))
	end)
end)
