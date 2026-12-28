-- English (base locale). Every UI string in the View, settings, and slash commands is
-- L["..."] with a literal key defined here; Tools/validate.py checks that.
-- Core action messages (ActionResult reasoning and errors) stay English, like the
-- website's command errors.
local L = LibStub("AceLocale-3.0"):NewLocale("Vintage", "enUS", true)
if not L then
	return
end

-- Slash commands
L["Commands:"] = true
L["Open or close the raid window"] = true
L["Show the current raid session"] = true
L["Start an empty raid session (asks to confirm)"] = true
L["Open settings"] = true
L["What Vintage does on a raid night, and where"] = true
L["Turn debug logging on or off"] = true
L["Debug logging on"] = true
L["Debug logging off"] = true
L["Unknown command %q. Type /vintage help."] = true
L["Name forms on this client (for the raid sync):"] = true
L["Your guild addon message came back from %s."] = true
L["Not in a guild, so no test message was sent."] = true
L["Error"] = true
L["Vintage is built for WoW: Forever. Some features may not work on this client."] = true

-- Raid window
L["Roster"] = true
L["Groups"] = true
L["Loot"] = true
L["Export"] = true
L["No raid imported"] = true
L["Import the guild's string to see the roster and who is in your group."] = true
L["No groups planned"] = true
L["Import the guild's string to see the groups it plans."] = true
L["This raid's import plans no groups."] = true
L["No loot recorded"] = true
L["Drops are recorded here during the raid."] = true
L["Nothing to export"] = true
L["Each boss kill takes a snapshot, and so does making the string."] = true
L["Drops"] = true
L["1 drop"] = true
L["%d drops"] = true
L["Item %d"] = true
L["Stood by"] = true
L["Came in"] = true
L["Didn't stand by"] = true
L["%d stood by"] = true
L["1 tank"] = true
L["%d tanks"] = true
L["1 healer"] = true
L["%d healers"] = true
L["1 melee"] = true
L["%d melee"] = true
L["1 ranged"] = true
L["%d ranged"] = true
L["Standby"] = true
L["Queued"] = true
L["Benched"] = true
L["Short %s"] = true
L["Loot priority"] = true
L["Loot priority (preview)"] = true
L["Preview: Give and Confirm work as usual, but nothing is given."] = true
L["Preview: would give %s to %s"] = true
L["Preview: give %s to %s? Press Confirm."] = true
L["Give"] = true
L["Not here"] = true
L["No priority list. Use the game's loot menu."] = true
L["Set loot method"] = true
L["Loot popup"] = true
L["When you are the master looter, show who gets each item beside the loot window."] = true
L["Loot popup quality"] = true
L["Reset loot popup position"] = true
L["Open the loot popup beside the loot window again, after dragging it."] = true
L["Items without a priority list show from this quality, unless the import sets one."] = true
L["Confirm"] = true
L["FenUI did not load. Reinstall Vintage."] = true

-- Import, from any tab
L["Import"] = true
L["Import again"] = true
L["Cancel"] = true
L["Replace the raid"] = true
L["Paste the guild's import string (it starts with !VIN:), then press Import."] = true

-- The header
L["Raid without an import"] = true
L["1 character"] = true
L["%d characters"] = true
L["%d in your group"] = true
L["1 snapshot"] = true
L["%d snapshots"] = true

-- Roster and Groups lists
L["Tanks"] = true
L["Healers"] = true
L["Melee"] = true
L["Ranged"] = true
L["Tank"] = true
L["Healer"] = true
L["Group %d"] = true
L["Not in a group"] = true
L["%d / %d in group"] = true
L["In group"] = true
L["Not in group"] = true
L["Invited"] = true
L["Declined"] = true
L["In another group"] = true
L["Offline"] = true
L["In group %d"] = true

-- Forming the raid
L["Invite"] = true
L["Whisper"] = true
L["Invite missing"] = true
L["Invite missing (%d)"] = true
L["Stop inviting"] = true
L["Arrange groups"] = true
L["Arrange groups (%d)"] = true
L["Stop arranging"] = true

-- Loot plan
L["Loot plan"] = true
L["Loot method"] = true
L["Master loot"] = true
L["Group loot"] = true
L["Threshold"] = true
L["%s or better"] = true
L["Not set"] = true
L["Priority lists"] = true
L["1 item"] = true
L["%d items"] = true
L["Poor"] = true
L["Common"] = true
L["Uncommon"] = true
L["Rare"] = true
L["Epic"] = true
L["Legendary"] = true

-- Export tab
L["Take a snapshot"] = true
L["Make export string"] = true
L["Snapshots: %d"] = true
L["Drops: %d"] = true
L["Kills: %d"] = true
L["Wipes: %d"] = true
L["1 kill"] = true
L["%d kills"] = true
L["1 wipe"] = true
L["%d wipes"] = true
L["Copy this into the website's Check an export (Ctrl+C)"] = true

-- Minimap button and compartment
L["Left-click: open the raid window"] = true
L["Right-click: settings"] = true

-- Settings
L["General"] = true
L["Minimap button"] = true
L["Show the Vintage button on the minimap."] = true
L["Debug logging"] = true
L["Send debug lines to Mechanic's console, when Mechanic is installed."] = true
L["Settings can't open during combat."] = true
L["BIS alert"] = true
L["When loot is rolled in Gargul, say when someone rolls BIS for a slot they already won with BIS."] = true

-- BIS alert (Gargul's rolls)
L["%s already used BIS for %s: %s"] = true
L["Can't win %s with BIS: %s"] = true
L["Repeat BIS win: %s won %s with BIS, but already used BIS for %s: %s"] = true
L["Couldn't check BIS rolls on %s: the game doesn't know its slot yet."] = true
L["Gargul isn't tracking BIS rolls. In its Roll Tracking settings, add BIS with minimum 1 and maximum 101."] = true
L["item %s"] = true
L["head"] = true
L["neck"] = true
L["shoulders"] = true
L["back"] = true
L["chest"] = true
L["wrists"] = true
L["hands"] = true
L["waist"] = true
L["legs"] = true
L["feet"] = true
L["rings"] = true
L["trinkets"] = true
L["ranged"] = true
L["weapons"] = true
L["main hand"] = true
L["off hand"] = true
L["one-hand"] = true
L["two-hand"] = true

-- BIS checks for whoever runs the loot
L["BIS checks when I run loot"] = true
L["For whoever awards loot in Gargul: tell a raider in raid chat when their BIS roll is for a slot they already used, mark that roll in Gargul, ask before you award it, and answer raiders who whisper you bis-rolls. Import the raid first, so Vintage knows the earlier wins."] =
	true
L["BIS used"] = true
L["[Vintage] %s already used BIS for %s on %s."] = true
L["[Vintage] %s already used BIS for %s."] = true
L["Please roll %s."] = true
L[" or "] = true
L["%s (%d left)"] = true
L["[Vintage] You can roll BIS on: %s."] = true
L["[Vintage] BIS already used: %s."] = true
L["[Vintage] You haven't used BIS this tier. You can roll it on every slot."] = true
L["[Vintage] You have used BIS on every slot this tier."] = true
L["[Vintage] The website's BIS record isn't loaded, so earlier wins may be missing."] = true
L["Couldn't say this in chat (%s): %s"] = true
L["BIS wins from the website aren't loaded, so earlier wins may be missed. Import this raid's string."] = true
L["This version of Gargul doesn't let Vintage ask before a repeat BIS award. The BIS alerts still work."] = true
L["Already used BIS"] = true
L["%s already used BIS for %s"] = true
L["Won: %s"] = true
L["Award %s to %s with BIS anyway?"] = true
L["Award anyway"] = true

-- Settings: About tab, and the Roster tab's button to it
L["About"] = true
L["What Vintage does"] = true
L["Version %s"] = true
L["Vintage runs the guild's raid nights with vintageguild.gg: the website plans the raid, this addon forms it and records it, and the website gets the results back."] =
	true
L["Before the raid"] = true
L["Import: paste the string the raid coordinator posts. The Import button is above every tab."] = true
L["Roster tab: everyone by role, and whether each is in, invited, declined, offline, or in another group. Hover a row to Invite or Whisper."] =
	true
L["Invite missing (Roster tab): invites the roster, tanks and healers first, and makes a raid as soon as two are in."] =
	true
L["Standby (Roster tab): the bench and why each person is on it. Once the start time has passed, the header says what the raid is short."] =
	true
L["Arrange groups (Groups tab): moves everyone into their planned group."] = true
L["During the raid"] = true
L["Every boss attempt is recorded, kill or wipe, and attendance is taken at the first pull and at each kill. Nothing to press."] =
	true
L["Loot tab: the drops at or above the loot threshold, who got each one, and from which boss."] = true
L["Set loot method (Loot tab): master loot to you, with the import's threshold, after a confirm."] = true
L["Loot popup: beside the loot window, who the guild's priority list says gets each item, and why. Give always asks first."] =
	true
L["BIS alert: when loot is rolled in Gargul, whoever awards it, the raid leader and assistants, and the roller hear when a BIS roll (/roll 101) is for a slot already won with BIS. Two rings and two trinkets are allowed."] =
	true
L["BIS checks when I run loot (off until you turn it on in these settings): the person awarding loot in Gargul answers those rolls in raid chat, and is asked before awarding one. Raiders can whisper them bis-rolls to see which slots they can still roll BIS on."] =
	true
L["After the raid"] = true
L["Stood by (Export tab): everyone on the bench is ticked. Untick anyone who didn't stand by; standing by counts as full attendance."] =
	true
L["Make export string (Export tab): copy it into the website's Check an export to record attendance, kills, and loot."] =
	true
L["RCLootCouncil: when it runs the loot council, the export string also carries its awards from this raid (who got each item, their answer, the votes), for the website."] =
	true
L["What you need"] = true
L["Raid leader or assistant to invite and arrange groups."] = true
L["Raid leader to set the loot method, and master looter for the loot popup and Give."] = true
L["The import string from vintageguild.gg: the raid, its roster, and its loot plan all come from it."] = true
L["More"] = true
L["/vintage opens the raid window, /vintage help lists the commands, and the minimap button opens the window (left-click) or these settings (right-click)."] =
	true
L["Problems or ideas: tell the officers in the guild Discord."] = true
