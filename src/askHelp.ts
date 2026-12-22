// Ask A.I.'s answers about Averages itself: how to do something in the app, where a setting is, what a word means.
// The answers are written here and given as they are, so nothing is guessed, nothing of the student's is read and the
// model isn't asked (it only puts an answer into another language). They match the Support Hub
// (averages.io/support) and the names in the app's Settings: when one of those changes, change it here too.

/** Where an answer's link goes: a Settings section, a page of the app, or the Support Hub. */
type To = { title: string; href: string; sub: string };
const APP = "https://app.averages.io";
const SECTIONS = {
  account: "Account", notifications: "Notifications", appearance: "Appearance", personal: "Personalization", apps: "Connected apps",
  ai: "A.I. Models", language: "Language", privacy: "Privacy", plan: "Plan", about: "About",
} as const;
const set = (id: keyof typeof SECTIONS): To => ({ title: `Settings > ${SECTIONS[id]}`, href: `${APP}/settings?section=${id}`, sub: "Open it in Averages" });
const page = (name: string): To => ({ title: name, href: `${APP}/${name.toLowerCase()}`, sub: "Open it in Averages" });
export const SUPPORT: To = { title: "Averages.io Support Hub", href: "https://averages.io/support", sub: "How-tos and answers" };
/** What Plus costs, as the app's Plan page says it. */
export const PLUS_PRICE = "$2.99 a month plus tax";

export interface HelpTopic { id: string; /** what a question about it looks like */ re: RegExp; /** one paragraph or step each */ say: string[]; to: To }

/** Asking how, where or whether, or saying something is wrong: what a question about using the app opens with. */
const HOW = "(?:how|where|who|can|could|do|does|is|are|why|what|whats|what's|which|when|will|should|i (?:can'?t|want|need|don'?t)|help|turn|switch|change|make|enable|disable|set|stop|hide|show|connect|disconnect|link|delete|cancel|install|download|find|get|remove)";
const LEAD = "(?:(?:hey|ok|okay|so|um|and|also|please|pls|yo)[,\\s]+)*";
/** A question that opens like one and has these words anywhere in it, but none of the second ones (another meaning). */
const q = (words: string, not = "") => new RegExp(`^${LEAD}(?=${HOW}\\b)${not ? `(?!.*(?:${not}))` : ""}.*(?:${words})`, "i");
const CHANGE = "(?:change|switch|set|turn|make|enable|disable|get|use|pick|choose|edit|add|update|customi[sz]e|remove|upload|put|move|reorder|rearrange|sort)";

/** Checked top to bottom: the first that fits is the answer, so the narrower ones come first. */
export const TOPICS: HelpTopic[] = [
  // ---- Plus and billing
  { id: "cancel-plus", re: q("\\b(?:cancel|end|stop|downgrade|unsubscribe|get rid of)\\b.*\\b(?:plus|subscription|plan|billing|paying)\\b|\\bunsubscribe\\b"), to: set("plan"),
    say: ["Open **Settings > Plan** and choose **Manage plan**. That opens Stripe, where you cancel Plus.", "You keep Plus until the end of what you paid for, then you're on Classic, which is free."] },
  { id: "refund", re: q("\\brefunds?\\b|\\bmoney back\\b|\\b(?:charged|billed) (?:twice|wrong|again)\\b"), to: set("plan"),
    say: ["For a refund or a charge that looks wrong, email **help@averages.io** and a person will read it.", "Your receipts are under **Settings > Plan > Manage plan**."] },
  { id: "plus", re: q("\\b(?:averages|a\\.?io) (?:plus|premium|pro)\\b|\\bplus (?:plan|subscription|cost|costs|include|includes|come|have|get|give|worth|free)\\b|\\b(?:get|buy|have|is|does|in|with|for|upgrade to) plus\\b(?!\\s*(?:\\d|or\\b|and\\b|minus|signs?\\b|a\\b|the\\b))|\\bis (?:averages(?:\\.io)?|this app|the app) free\\b|\\b(?:averages(?:\\.io)?|this app|the app) cost\\b"), to: set("plan"),
    say: ["Averages is free for your grades, assignments, files, calendar and messaging your teachers.", `**Averages Plus** is ${PLUS_PRICE}. It adds browser notifications, calendar sync and Ask A.I. (about 100 questions a day). It renews monthly until you cancel.`, "It's in **Settings > Plan**. If that page says everything is free right now, there's nothing to buy."] },
  // ---- Ask A.I. itself
  { id: "ask-limit", re: q("\\bneurons?\\b(?=.*\\b(?:left|limit|mean|used?|day|reset|here|averages|ask|ai)\\b)|\\b(?:how many|limit|run out of|more|out of)\\b.*\\bquestions?\\b.*\\b(?:ask (?:you|a\\.?i\\.?)|a day|per day|daily|left)\\b|\\b(?:ask a\\.?i\\.?|your|daily|question) (?:limit|allowance)\\b"), to: set("ai"),
    say: ["Ask A.I. has a daily allowance, counted in neurons (how much computing an answer took). It's 1,000 a day, about 100 everyday questions.", "Each answer shows what it used when you point at it. The allowance resets at midnight UTC."] },
  { id: "ask-history", re: q("\\b(?:chat history|saved chats?|(?:old|past|previous) (?:chats?|conversations?)|save (?:my|this|these|our) (?:chats?|conversations?))\\b"), to: set("ai"),
    say: ["Chat history is off until you turn it on, and it only works in the installed Averages app on a computer.", "1. Install the app in **Settings > About > Install app**.", "2. In the app, open **Settings > A.I. Models > Ask A.I.** and turn on **Chat history and on-device prep**.", "Your chats are saved on that computer only, and turning it off deletes them."] },
  { id: "ask-privacy", re: q("\\b(?:do|does|are|is|will|can)\\b.*\\b(?:you|u|ask a\\.?i\\.?|averages)\\b.*\\b(?:sav(?:e|ing)|stor(?:e|ing)|keep(?:ing)?|train|log|record|remember|share|sell)\\b.*\\b(?:what i|questions?|chats?|data|grades?|info|information)\\b|\\bwhat happens to my (?:questions?|chats?)\\b", "\\bwith\\b|\\bfiles?\\b"), to: { title: "Ask A.I. Privacy", href: "https://averages.io/ai/privacy-policy", sub: "averages.io" },
    say: ["Your grades and what you ask aren't kept on Averages' servers, and Averages never sells them.", "For Ask A.I., Averages keeps only which boxes you ticked and how much you've used today. If you turned on chat history, those chats stay on your own computer."] },
  { id: "ask-wrong", re: q("\\b(?:you|u|ask a\\.?i\\.?|answers?)\\b.*\\b(?:always right|accurate|trust(?:ed|worthy)?|reliable|make mistakes)\\b|\\btrust (?:you|ask a\\.?i\\.?)\\b"), to: set("ai"),
    say: ["Not always. A.I. can be wrong, so check anything important on the page it links to. The grades and due dates in Schoology are the real ones."] },
  { id: "agent", re: q("\\b(?:webmcp|my (?:own )?(?:ai |a\\.i\\. )?agents?|onboard (?:my|an?) (?:ai |a\\.i\\. )?agent)\\b"), to: set("ai"),
    say: ["Averages can work with an A.I. agent in Chrome on a computer. Open **Settings > A.I. Models**, choose **Onboard your AI agent**, and paste the guide it copies into your agent.", "Agents can only read. They can't turn in work or change anything in Schoology."] },
  // ---- the look
  { id: "windowed", re: q("\\b(?:windowed|full ?screen)\\b(?!.*\\b(?:video|game|file|pdf|preview)\\b)|\\bold (?:look|layout|version|design)\\b"), to: set("appearance"),
    say: ["Averages has two layouts with the same classes and grades. **Fullscreen** uses the whole screen. **Windowed** is a lighter version in a window over your wallpaper.", "Switch in **Settings > Appearance**, under **Window**."] },
  { id: "potato", re: q("\\bpotato\\b(?=.*\\b(?:mode|do|does|mean|on|off|setting)\\b)|\\b(?:averages(?:\\.io)?|the app|this app|the site|this site|this website|everything here)\\b.*\\b(?:slow|lag|lags|laggy|lagging|faster)\\b|\\b(?:animations?|reduce motion)\\b.*\\b(?:off|on|stop|remove)\\b|\\b(?:turn off|stop|disable|reduce)\\b.*\\b(?:animations|motion)\\b"), to: set("appearance"),
    say: ["Turn on **Potato mode** in **Settings > Appearance**, under **Speed**. It turns off animations and uses your device's own font, so Averages runs faster on slower computers."] },
  { id: "dark", re: q("\\b(?:dark|light|night) (?:mode|theme)\\b(?=.*\\b(?:averages|app|setting|on|off|here)\\b)|\\b(?:turn|switch|change|enable|disable|use|get|have|has|there|make|put|set|find)\\b.*\\b(?:dark|light|night) (?:mode|theme)\\b|\\baccent colou?r\\b|\\b(?:colou?rs?|theme) (?:of|in|on|for) (?:averages(?:\\.io)?|the app|this app|the site)\\b|\\bchange (?:the|my) (?:theme|colou?rs?|accent)\\b", "\\b(?:essay|book|novel|story|play|poem|wave|gatsby|slides?|docs?|project)\\b"), to: set("appearance"),
    say: ["Open **Settings > Appearance**. Under **Colors**, pick Light, Dark or System for the mode, and choose an accent color."] },
  { id: "hide-grades", re: q("\\b(?:hide|blur|cover)\\b.*\\b(?:my |the )?(?:grades?|scores?)\\b"), to: set("appearance"),
    say: ["Turn on **Hide grades until tapped** in **Settings > Appearance**, under **Grades**. Grades and scores stay blurred until you tap one."] },
  { id: "decimals", re: q("\\bdecimals?\\b(?=.*\\b(?:grades?|averages|show|hide|off|on)\\b)(?!.*\\b(?:fraction|convert|multiply|divide|round|add|subtract)\\b)"), to: set("appearance"),
    say: ["Open **Settings > Appearance**. Under **Grades**, **Decimals on grades** picks whole percents (97%) or one decimal (97.3%)."] },
  { id: "clock", re: q("\\b(?:24|12)[ -]?hour (?:clock|time|format)\\b|\\bmilitary time\\b.*\\b(?:averages|app|show|setting|turn)\\b|\\bweek starts?\\b.*\\b(?:sunday|monday|on)\\b"), to: set("appearance"),
    say: ["Open **Settings > Appearance**. **Dates and times** has the clock (12 or 24 hour), the day your week starts on, and how due dates show."] },
  { id: "timezone", re: q("\\btime ?zones?\\b(?=.*\\b(?:change|set|averages|app|wrong|my|due|setting|fix)\\b)|\\b(?:change|set|fix|wrong)\\b.*\\btime ?zone\\b"), to: set("account"),
    say: ["Open **Settings > Account** and use **Time zone**, under **Using Averages**. Due dates and the calendar follow it. If you don't pick one, it uses your device's."] },
  { id: "language", re: q(`\\b${CHANGE}\\b.*\\blanguage\\b(?!.*\\b(?:class|essay|arts|course)\\b)|\\b(?:averages(?:\\.io)?|the app|this app|the site)\\b.*\\bin (?:spanish|french|german|portuguese|chinese|english)\\b|\\btranslate (?:averages|the app|this app|the site|class names|posts)\\b`), to: set("language"),
    say: ["Open **Settings > Language** and pick English, Spanish, French, Portuguese, German or Chinese.", "**Advanced translation**, on the same page, also translates class names, titles, posts and messages. It comes with Plus."] },
  // ---- making it yours
  { id: "photo", re: q("\\b(?:profile|account) (?:photo|picture|pic|image)\\b|\\bpfp\\b|\\bmy (?:photo|picture|pic|avatar)\\b(?!.*\\b(?:assignment|project|essay|turn in)\\b)|\\bchange my (?:display )?name\\b"), to: set("account"),
    say: ["Your name and photo are at the top of **Settings > Account**. Profile pictures are free for everyone.", "To let classmates who use Averages see your photo, turn on **Show my photo to classmates** in **Settings > Privacy**."] },
  { id: "course-order", re: q("\\b(?:order|reorder|rearrange|sort|move)\\b.*\\b(?:my |the )?(?:classes|courses)\\b(?!.*\\b(?:grade|gpa|lowest|highest|best|worst)\\b)|\\b(?:class|course) order\\b"), to: set("personal"),
    say: ["Open **Settings > Personalization** and move your classes under **Course order**. **Home shortcuts**, on the same page, are the buttons on Home.", "The order stays on this device for now. It doesn't sync."] },
  { id: "start-page", re: q("\\b(?:start|starting|first|landing|default) page\\b|\\bopens? (?:to|on) (?:grades|calendar|assignments|courses|messages|files)\\b|\\bopen averages (?:to|on)\\b"), to: set("account"),
    say: ["Open **Settings > Account**. Under **Using Averages**, **Open to** picks the page you see first."] },
  { id: "keyboard", re: q("\\b(?:keyboard shortcuts?|hot ?keys?|shortcut keys?|key ?binds?)\\b(?!.*\\b(?:docs|word|excel|slides|windows|mac|chrome|copy|paste)\\b)"), to: set("about"),
    say: ["**Ctrl K** (**⌘ K** on a Mac) searches everything from any page, **/** jumps to the page's own search box, and **Esc** closes a popup.", "You can change the first two in **Settings > About**, under **Keyboard shortcuts**."] },
  { id: "install", re: q("\\binstall\\b.*\\b(?:averages(?:\\.io)?|the app|this app|app|this)\\b|\\b(?:is there|do you have|have|make|get|download)\\b.*\\b(?:an app|averages app|desktop app|the averages(?:\\.io)? app|phone app|mobile app)\\b|\\bdownload averages\\b", "\\bapps? (?:for|to|that|like)\\b(?! averages)"), to: set("about"),
    say: ["Averages runs in your browser, and on a computer you can install it so it opens in its own window.", "In **Chrome or Edge**: open **Settings > About** and choose **Install** next to **Install app**.", "In **Safari on a Mac** (macOS Sonoma or later): choose **File**, then **Add to Dock**."] },
  // ---- notifications and calendar
  { id: "notifications", re: q("\\b(?:notifications?|push alerts?)\\b|\\b(?:notify|alert|remind) me\\b(?=.*\\b(?:when|if|before)\\b)", "\\bschoology\\b|\\bdo i have\\b|\\b(?:any|my) (?:new|unread)\\b|\\bwhat (?:are|were|notifications)\\b"), to: set("notifications"),
    say: ["1. Open **Settings > Notifications** and turn on **Browser notifications**.", "2. Choose **Allow** when your browser asks.", "3. Pick what you want: grades, new assignments, due dates, messages or announcements.", "They come with Averages Plus. Not getting any? Check that your browser and your device both allow notifications from Averages, then use **Send a test notification**."] },
  { id: "calendar-sync", re: q("\\b(?:google|apple|outlook) calendar\\b|\\b(?:sync|export|link|connect|add)\\b.*\\bcalendar\\b(?!.*\\b(?:event|test|quiz|essay)\\b)|\\bcalendar (?:sync|link)\\b|\\bical\\b"), to: set("apps"),
    say: ["Turn on **Calendar sync** in **Settings > Connected apps**. You get a link, with buttons to add it to Google Calendar or Apple Calendar, and your due dates stay up to date there.", "It comes with Averages Plus. Anyone with the link can see your due dates, so keep it to yourself. **New link** makes the old one stop working."] },
  // ---- turning in and connected apps
  { id: "file-type", re: q("\\bnot (?:offered|listed|showing|there)\\b.*\\bfile types?\\b|\\b(?:file )?(?:type|format)s?\\b.*\\b(?:not (?:there|offered|listed|showing)|isn'?t (?:there|offered|listed|showing)|missing|can'?t pick)\\b|\\bwhy can'?t i (?:turn in|submit)\\b.*\\bas (?:a |an )?(?:pdf|word|excel|powerpoint)\\b"), to: SUPPORT,
    say: ["Averages only offers the types your file can really be saved as. A Canva poster can't become a spreadsheet, so Excel isn't listed for it.", "Need another type? Save the file as that type in its own app first, then turn in the saved copy."] },
  { id: "disconnect", re: q("\\b(?:disconnect|unlink|remove)\\b.*\\b(?:canva|google(?: drive)?|drive|one ?drive|microsoft|apps?)\\b(?!.*\\b(?:file|essay|doc)\\b)"), to: set("apps"),
    say: ["Open **Settings > Connected apps** and choose **Disconnect** next to the app. Averages forgets its sign-in right away.", "You can also remove Averages from the app's own account settings at Canva, Google or Microsoft."] },
  { id: "turn-in-drive", re: q("\\b(?:turn(?:ing)?(?: \\w+){0,3} in|submit|hand(?:ing)?(?: \\w+){0,3} in|upload|attach)\\b.*\\b(?:canva|google (?:drive|docs?|slides|sheets)|drive|one ?drive)\\b"), to: page("Assignments"),
    say: ["1. Open the assignment and choose **Turn in**.", "2. Choose **Google Drive**, **OneDrive** or **Canva**, and sign in the first time.", "3. Pick your file or design.", "4. Choose the type to turn it in as, then **Turn in**.", "Google Docs, Sheets and Slides go in as Word, Excel or PowerPoint, or as PDF, up to 95 MB."] },
  { id: "connect", re: q("\\b(?:connect|link|hook up|add|use|set up)\\b.*\\b(?:canva|google drive|my drive|one ?drive)\\b"), to: set("apps"),
    say: ["Open **Settings > Connected apps** and choose **Connect** next to Google Drive, Canva or OneDrive. Sign in there and allow Averages.", "After that you can turn in from it. Averages only sees the files you pick."] },
  { id: "turn-in", re: /^(?:(?:hey|ok|okay|so|um|and|also)[,\s]+)*(?:how (?:do|can|would|should) (?:i|you|u)|where (?:do|can) i|can i|what'?s the way to)\s+(?:turn in|submit|hand in)(?:\s+(?:an?|my|the|some))?(?:\s+(?:assignments?|work|homework|files?|something|stuff|things?))?(?:\s+(?:in|on|with|using|through|here|from)(?:\s+(?:averages(?:\.io)?|the app|this app|here))?)?\s*[?.!]*$/i, to: page("Assignments"),
    say: ["1. Open the assignment and choose **Turn in**.", "2. Add a file from your computer, or pick one from **Google Drive**, **OneDrive** or **Canva**.", "3. Choose **Turn in**. It goes to your teacher in Schoology.", "I can't turn work in for you."] },
  // ---- grades: how the app works them out, not what they are
  { id: "projected", re: q("\\b(?:projected|predicted|on track) grades?\\b(?=.*\\b(?:mean|means|work|works|calculated|worked out|come from|accurate|different)\\b)|\\bwhat(?:'?s| is| are) (?:an? |the )?(?:projected|predicted) grades?\\s*\\?*$"), to: page("Grades"),
    say: ["A **projected grade** is an estimate of where a class is heading if you keep doing what you've been doing. It uses each score's points, your class's category weights and your recent work.", "The arrow shows if it's above, below or level with your grade now. Your teacher's gradebook is the real number."] },
  { id: "gpa-how", re: q("\\bgpa\\b.*\\b(?:calculated|worked out|work|works|figured|computed|scale|settings?)\\b|\\b(?:calculate|figure out|work out|change|edit)\\b.*\\bgpa\\b(?!.*\\b(?:if|need)\\b)"), to: page("Grades"),
    say: ["Averages turns each class's letter into points and averages them. The weighted GPA adds 0.5 for Honors and 1.0 for AP or IB. It guesses each class's level from its name until you set it.", "If your school's scale is different, open **Grades** and choose **GPA scale** under **This term so far**. For your own GPA, ask me \"what's my GPA?\""] },
  { id: "report-card", re: q("\\breport card\\b.*\\b(?:pdf|print|download|make|get|averages|app|find)\\b|\\b(?:make|get|download|print|find)\\b.*\\breport card\\b|\\b(?:print|pdf of|download) my grades\\b"), to: page("Grades"),
    say: ["Open **Grades** and choose **Report card** under **This term so far**. A one-page PDF of your current grades downloads right away.", "It's made on your device and it isn't an official school record."] },
  { id: "what-if-tool", re: q("\\bwhat[ -]?if (?:grades?|calculator|tool|scores?)\\b"), to: page("Grades"),
    say: ["Open **Grades** and choose **What-if grades**. Type a score before you get it back and see what it does. Nothing there changes your real grade.", "You can also ask me, like \"what if I get a 90 on the next chem test?\""] },
  { id: "missing-means", re: q("\\bwhat (?:does|do) (?:\"|“)?missing(?:\"|”)? mean(?: (?:here|on averages|in averages|in the app|on an? assignment|on my assignments?))?\\s*\\?*$|\\bwhy (?:does|do|is|are)\\b.*\\b(?:say|says|marked|showing|show)\\b.*\\bmissing\\b.*\\b(?:turned|submitted|handed|did)\\b"), to: page("Assignments"),
    say: ["**Missing** means your teacher marked it missing in Schoology. It counts as a zero until you turn it in and it's graded.", "Turned it in already? Your teacher may not have graded it yet. The mark clears once they do."] },
  { id: "different", re: q("\\b(?:grades?|gpa|averages(?:\\.io)?|scores?)\\b.*\\b(?:different|not match|doesn'?t match|don'?t match|off|wrong)\\b.*\\b(?:schoology|power ?school|portal|gradebook|website)\\b|\\b(?:averages(?:\\.io)?|grades?)\\b.*\\bmatch(?:ing)?\\b.*\\b(?:schoology|power ?school|portal)\\b|\\b(?:schoology|power ?school|portal)\\b.*\\b(?:different|not match|doesn'?t match|don'?t match)\\b.*\\b(?:here|averages|app|grades?)\\b"), to: SUPPORT,
    say: ["Your grade comes straight from Schoology, so the two should match. If they don't:", "1. Press **Synced** at the top to check for changes now. A new grade can take a moment to show up.", "2. Make sure you aren't looking at the projected grade. That one is an estimate, so it's meant to be different.", "Still wrong? Send it in **Settings > About > Send feedback** with the class name."] },
  { id: "sync", re: q("\\bhow often\\b.*\\b(?:sync|syncs|update|updates|refresh|refreshes|check|checks)\\b(?!.*\\b(?:teacher|mr|ms|mrs)\\b)|\\b(?:refresh|resync|re-sync|force sync|sync now)\\b(?!.*\\b(?:devices?|calendar|memory|knowledge)\\b)|\\b(?:averages(?:\\.io)?|the app|this app|it|this)\\b.*\\b(?:not|isn'?t|stopped|won'?t|doesn'?t) (?:sync|syncing|update|updating|refresh|refreshing|load|loading)\\b|\\b(?:isn'?t|won'?t|doesn'?t|not)\\b.*\\b(?:averages(?:\\.io)?|the app|this app)\\b.*\\b(?:sync|syncing|update|updating|refresh|refreshing|load|loading)\\b"), to: set("account"),
    say: ["Averages checks Schoology for changes every 30 seconds while it's open (every minute when your device is saving data or battery). Press **Synced** at the top to check right away.", "If nothing updates, make sure **Background refresh** is on in **Settings > Account**, and check the status page at api.averages.io/status."] },
  // ---- account, privacy, data
  { id: "delete-account", re: q("\\b(?:delete|remove|erase|close|deactivate)\\b.*\\b(?:my |the )?(?:averages )?(?:account|(?:all )?my data)\\b"), to: set("privacy"),
    say: ["Open **Settings > Privacy** and choose **Delete** next to **Delete your account**. Averages deletes everything it keeps for you: synced settings, photo, app connections, notifications, calendar link and verified email.", "If you have Plus, cancel it in **Settings > Plan** first and delete your account once it ends. Your Schoology account isn't touched."] },
  { id: "download-data", re: q("\\b(?:download|export|copy of|get)\\b.*\\bmy (?:own )?(?:averages )?data\\b"), to: set("privacy"),
    say: ["Open **Settings > Privacy** and choose **Download** next to **Download your data**."] },
  { id: "incognito", re: q("\\bincognito\\b(?!.*\\b(?:chrome|browser|google)\\b)|\\bclassic mode\\b|\\bunder 13\\b"), to: set("privacy"),
    say: ["In **Incognito**, nothing about you is stored on Averages' servers. Everything stays in this browser, so sync across devices, notifications, calendar sync and Plus are off.", "In **Classic**, your settings, starred things and drafts are saved so they follow you. Switch in **Settings > Privacy**. Accounts under 13 always use Incognito."] },
  { id: "devices", re: q("\\b(?:sync|save|keep|same|follow)\\b.*\\b(?:devices?|computers?|other (?:laptop|computer))\\b|\\bsettings\\b.*\\b(?:follow|other device|another device|new (?:computer|laptop|chromebook))\\b"), to: set("privacy"),
    say: ["In Classic, **Sync across devices** is always on. Your settings, name and photo are the same everywhere you sign in. Your grades are never kept.", "Class nicknames and the order of your classes stay on each device for now."] },
  { id: "privacy", re: q("\\b(?:averages(?:\\.io)?|the app|this app|you guys)\\b.*\\b(?:safe|private|secure|see my (?:password|grades)|my password|spy|track)\\b|\\bwho (?:can )?sees? my (?:grades|data|password)\\b|\\bis my (?:data|info|information|password|account)\\b.*\\b(?:safe|private|secure|sold|stored|saved)\\b"), to: { title: "Privacy Policy", href: "https://averages.io/privacy-policy", sub: "averages.io" },
    say: ["You sign in on Schoology's own page, so Averages never sees your password. Your grades pass through to your screen. They aren't kept and never sold.", "What Averages does keep is only for features you use, like your synced settings. **Settings > Privacy** has a download of it and a way to delete it."] },
  { id: "sign-out", re: q("\\b(?:sign|log)(?:ing|ged)?[ -]?out\\b", "\\b(?:canvas|google|gmail|schoology|canva|power ?school|microsoft|one ?drive|chromebook|chrome)\\b"), to: set("account"),
    say: ["**Sign out** is at the bottom of **Settings > Account**, and in the menu under your picture. It clears what Averages saved on this device.", "Used a shared or lost device? **Sign out everywhere**, on the same page, signs you out of all of them."] },
  { id: "school", re: q("\\b(?:my|our|other|another|friend'?s?|which|what) schools?\\b.*\\b(?:use|supported|support|work|works|get|have|add)\\b.*\\b(?:averages(?:\\.io)?|this app|the app|this|it)\\b|\\b(?:which|what) schools?\\b.*\\b(?:supported|work with|can use)\\b"), to: { title: "For schools", href: "https://averages.io/for-schools", sub: "averages.io" },
    say: ["Averages works with schools that use Schoology and have turned on Averages.io. The school's IT team adds it from the Schoology App Center.", "Someone at a school can email **schools@averages.io**."] },
  { id: "message-teacher", re: /^(?:(?:hey|ok|okay|so)[,\s]+)*(?:how (?:do|can) i|where (?:do|can) i|can i)\s+(?:message|email|contact|dm|write to)\s+(?:my |a |the )?teachers?(?:\s+(?:in|on|from|with)\s+(?:averages(?:\.io)?|here|the app|this app))?\s*[?.!]*$/i, to: page("Messages"),
    say: ["Open **Messages** and start a new one, or find your teacher in **Contacts**. It goes through Schoology.", "I can't send messages, but I can help you write one."] },
  { id: "contact", re: q("\\b(?:report|found|send|have|file)\\b.*\\b(?:a bug|bugs|feedback|an idea for (?:averages|the app)|feature request|suggestion for (?:averages|the app))\\b|\\b(?:contact|email|reach|talk to)\\b.*\\b(?:averages(?:\\.io)?|support|customer service|the developers?|a human|a real person)\\b|\\b(?:help center|support (?:page|hub|email))\\b"), to: SUPPORT,
    say: ["Email **help@averages.io** and a person will read it. For a bug or an idea, use **Settings > About > Send feedback**.", "The Support Hub has how-tos for most things in the app."] },
];

/** Something about the app that none of the topics cover. Words about their own work mean it's a lookup, not this. */
const ABOUT_APP = /\b(?:averages\.io|averages (?:app|plus|settings?)|(?:in|on|use|using|with|made|makes|owns?|is) averages\b(?! (?:of|for|in|as|and)\b)|(?:the|this) app\b(?! (?:project|assignment|essay|lab|worksheet|quiz|test|design)\b))/i;
const OWN_WORK = /\b(?:due|grades?|scores?|gpa|missing|assignments?|homework|projects?|essays?|quiz(?:zes)?|tests?|exams?|class(?:es)?|teachers?|periods?)\b/i;
const ASKS = new RegExp(`^${LEAD}${HOW}\\b`, "i");
/** "where is that?", "how do I turn it off?", "is it free?": more about the app answer just given. */
const MORE = /^(?:(?:ok(?:ay)?|and|so|but|wait)[,\s]+)*(?:where(?:'s| is| do i find)? (?:is )?(?:that|it|this)|how do i (?:(?:do|find|change|use|get to|undo) (?:that|it|this)|turn (?:that|it|this) (?:on|off)|turn (?:on|off) (?:that|it|this))|(?:can|could) you (?:say|explain) that again|say that again)\s*[?.!]*$/i;

const DONT_KNOW: HelpTopic = { id: "unknown", re: /$^/, to: SUPPORT,
  say: ["I don't have an answer for that about Averages, and I'd rather not guess.", "The Support Hub covers most of the app, or email **help@averages.io** and a person will read it."] };

/** The answer to a question about the app itself, or null when it isn't one. */
export function appHelp(question: string, history: { q: string }[] = []): HelpTopic | null {
  const t = question.trim().replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  if (!t || t.length > 200) return null;
  const hit = TOPICS.find((x) => x.re.test(t));
  if (hit) return hit;
  if (MORE.test(t) && history.length) { const before = appHelp(history[history.length - 1].q); if (before && before !== DONT_KNOW) return before; }
  return ASKS.test(t) && ABOUT_APP.test(t) && !OWN_WORK.test(t) ? DONT_KNOW : null;
}
