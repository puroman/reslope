// Each slug has one illustration and one state, held in memory for this visit.
const sets = [
  {word: "artifacts", ending: "from any agent.", covers: ["porto", "census", "reads", "studio"]},
  {word: "slide decks", ending: "ready to share.", covers: ["orbit", "story", "trek", "anemone"]},
  {word: "tasks", ending: "in order.", covers: ["launch", "sprint-4", "board", "party"]},
  {word: "docs", ending: "easy to find.", covers: ["release", "walks", "runbook", "brief"]},
  {word: "apps", ending: "a link away.", covers: ["tint", "bake", "frame", "rally"]},
  {word: "client work", ending: "in one place.", covers: ["via", "loop", "etna", "press"]},
  {word: "tools", ending: "on hand.", covers: ["visits", "budget", "inbox", "display"]},
  {word: "work", ending: "on your server.", covers: ["traffic", "shift", "stock", "type-lab"]},
];

const examples = {
  porto: {
    title: "Porto",
    type: "Travel plan",
    task: "Leave a little later.",
    fact: "The 08:10 train gets in at 10:45. The others would prefer breakfast before you go.",
    act: "Take the 09:40",
    updated: "Now arriving at 12:15. Breakfast is back on and you still have time to walk to the river.",
    undo: "Take the 08:10",
    metric: ["08:10", "09:40"]
  },
  census: {
    title: "Census",
    type: "Survey",
    task: "How do you get here?",
    fact: "Twelve of the first 30 visitors cycled. Add your own bike trip to the count.",
    act: "I cycled",
    updated: "Thirteen of 31 visitors cycled. That is about 42% of the people who answered.",
    undo: "Remove my trip",
    metric: ["40%", "42%"]
  },
  reads: {
    title: "Reads",
    type: "Book list",
    task: "A place for a book you loved.",
    fact: "Three books are on the list. Add The Wind in the Willows for the next book club.",
    act: "Add the book",
    updated: "The Wind in the Willows is fourth on the shared reading list. Everyone can see it.",
    undo: "Remove the book",
    metric: ["3 books", "4 books"]
  },
  studio: {
    title: "Studio",
    type: "Shared calendar",
    task: "A quiet morning.",
    fact: "The studio has two open desks on Friday. Hold one before the team meeting.",
    act: "Reserve a desk",
    updated: "One desk left. Your Friday reservation is on the team calendar.",
    undo: "Cancel my desk",
    metric: ["2 free", "1 free"]
  },
  orbit: {
    title: "Orbit",
    type: "Pitch deck",
    task: "A library for tools.",
    fact: "Most drills spend the week in a drawer. Orbit lets neighbours borrow one for an afternoon.",
    act: "Next slide",
    updated: "In the first month, 42 local workshops made 305 tools available. Open on Saturdays, too.",
    undo: "First slide",
    metric: ["01", "02"]
  },
  story: {
    title: "Story",
    type: "Slides",
    task: "Show the team what happened.",
    fact: "The opening slide shows a week of visits. Turn the page to see when most people stopped by.",
    act: "Next slide",
    updated: "The final three days brought in 56% of the week’s visits. The team wants a live view.",
    undo: "Title slide",
    metric: ["01", "02"]
  },
  trek: {
    title: "Trek",
    type: "Trip recap",
    task: "What did we walk?",
    fact: "A week in the mountains in six slides. See the route on the next slide.",
    act: "Next slide",
    updated: "Day two. The ridge route took us above the clouds before lunch.",
    undo: "First slide",
    metric: ["01", "02"]
  },
  anemone: {
    title: "Anemone",
    type: "Brand pitch",
    task: "A mark for the flower shop.",
    fact: "The shop needs a sign that works in three colours and on a receipt.",
    act: "Next slide",
    updated: "The one-ink version fits on every receipt. The flower stays recognisable.",
    undo: "First slide",
    metric: ["01", "02"]
  },
  launch: {
    title: "Launch",
    type: "Checklist",
    task: "Make the last check.",
    fact: "Sign-up and the welcome email are ready. Check off the privacy review.",
    act: "Finish review",
    updated: "All three checks passed. The team can take the next step together.",
    undo: "Reopen review",
    metric: ["2 of 3", "3 of 3"]
  },
  "sprint-4": {
    title: "Sprint 4",
    type: "Issue tracker",
    task: "One thing left to ship.",
    fact: "The build and docs are ready. Send the release notes to finish the sprint.",
    act: "Mark notes sent",
    updated: "Three out of three. The release notes went out with the build.",
    undo: "Reopen task",
    metric: ["2 of 3", "3 of 3"]
  },
  board: {
    title: "Board",
    type: "Project tracker",
    task: "Give the winning task an owner.",
    fact: "The team voted to add offline reading. The task needs an owner.",
    act: "Assign to me",
    updated: "You took the task. It moves from the backlog to the active column.",
    undo: "Return to backlog",
    metric: ["To do", "Active"]
  },
  party: {
    title: "Party",
    type: "Guest list",
    task: "One more name to add.",
    fact: "Ada can make it on Friday. Add her to the list for the last seat.",
    act: "Add Ada",
    updated: "All 32 seats are taken. Ada is on the list.",
    undo: "Undo",
    metric: ["31", "32"]
  },
  release: {
    title: "Release",
    type: "Product brief",
    task: "Ready for a second opinion?",
    fact: "See the page as a reviewer who can read the brief and leave a comment.",
    act: "Preview reviewer",
    updated: "The reviewer can leave feedback. The editing controls stay with you.",
    undo: "Back to editor",
    metric: ["Editor", "Review"]
  },
  walks: {
    title: "Walks",
    type: "Field notes",
    task: "A note from the trail.",
    fact: "Lin noted two birds near the footbridge. Add the heron spotted upstream.",
    act: "Add a heron",
    updated: "Three birds recorded. The heron is now part of the next walk’s notes.",
    undo: "Undo sighting",
    metric: ["2 birds", "3 birds"]
  },
  runbook: {
    title: "Runbook",
    type: "Incident notes",
    task: "A fix to remember.",
    fact: "The team found that one job was running twice. Add the fix to the runbook.",
    act: "Save the fix",
    updated: "Step four now says “Check for a duplicate job in the schedule.”",
    undo: "Undo edit",
    metric: ["3 steps", "4 steps"]
  },
  brief: {
    title: "Brief",
    type: "Design brief",
    task: "When do the doors open?",
    fact: "The opening is on the 18th. Add a 7 pm start time to the brief.",
    act: "Add start time",
    updated: "The brief now reads Friday the 18th at 7 pm. Everyone has the same time.",
    undo: "Remove time",
    metric: ["18", "19:00"]
  },
  tint: {
    title: "Tint",
    type: "Colour pair",
    task: "Pick a second colour.",
    fact: "The palette pairs warm orange with blue. Swap in a cool green and see how the pair feels.",
    act: "Try green",
    updated: "The second colour is now #146457. The warm side of the pair stays the same.",
    undo: "Use blue",
    metric: ["#3537F2", "#146457"]
  },
  bake: {
    title: "Bake",
    type: "Recipe scaler",
    task: "Bring two more people.",
    fact: "Four servings need 200 g of flour, 100 g of butter and two eggs.",
    act: "Make six servings",
    updated: "For six, use 300 g of flour, 150 g of butter and three eggs.",
    undo: "Make four",
    metric: ["200 g", "300 g"]
  },
  frame: {
    title: "Frame",
    type: "Crop tool",
    task: "A square for the cover.",
    fact: "This photo is framed at 3 to 2. Try a square crop for the cover image.",
    act: "Crop to square",
    updated: "The image now has equal sides. The original framing is one click away.",
    undo: "Restore full frame",
    metric: ["3 : 2", "1 : 1"]
  },
  rally: {
    title: "Rally",
    type: "Score keeper",
    task: "Who won that last point?",
    fact: "It is 9–10. Record a point for the green team to bring the game level.",
    act: "Point to green",
    updated: "Ten all. The game goes on until one team leads by two.",
    undo: "Undo last point",
    metric: ["9–10", "10–10"]
  },
  via: {
    title: "Via",
    type: "Travel studio",
    task: "A revised itinerary for Via.",
    fact: "The client asked for an earlier start. Offer the morning crossing instead.",
    act: "Use 09:40",
    updated: "The 09:40 sailing leaves enough time for lunch at the market.",
    undo: "Restore trip",
    metric: ["13:15", "09:40"]
  },
  "loop": {
    title: "Loop",
    type: "Pitch review",
    task: "A pitch for Loop.",
    fact: "The founder sent the latest slide deck for your comments. Check how many people joined.",
    act: "Next slide",
    updated: "Three neighbourhoods and 240 active borrowers. June was the best month yet.",
    undo: "First slide",
    metric: ["01", "02"]
  },
  etna: {
    title: "Etna",
    type: "Brand review",
    task: "A colour for Etna.",
    fact: "The studio wants a darker ink for the next edition. Compare the two swatches.",
    act: "Try deep red",
    updated: "Deep red is now on the proof. The client can compare it with the first choice.",
    undo: "Original ink",
    metric: ["01", "#9B2419"]
  },
  press: {
    title: "Press",
    type: "Type proof",
    task: "A proof for Press.",
    fact: "The design team is choosing a typeface for the new masthead. Compare the serifs.",
    act: "Try a serif",
    updated: "The proof now uses a serif. Everyone reviews it at the same link.",
    undo: "Use sans",
    metric: ["Sans", "Italic"]
  },
  visits: {
    title: "Visits",
    type: "Web analytics",
    task: "Read the week at a glance.",
    fact: "The site welcomed 4,820 visits. View just the visitors who came back.",
    act: "Show returning",
    updated: "1,720 visits came from people who had been here before, about 36% of this week’s total.",
    undo: "Show all visits",
    metric: ["4,820", "1,720"]
  },
  budget: {
    title: "Budget",
    type: "Project spend",
    task: "Room for a final print run?",
    fact: "You have spent £1,200 of £2,000. Add the £300 print estimate and see what is left.",
    act: "Add £300 print run",
    updated: "With the print run, £500 is left. The project is at 75% of its budget.",
    undo: "Remove print run",
    metric: ["60%", "75%"]
  },
  inbox: {
    title: "Inbox",
    type: "Meeting notes",
    task: "What did we agree to do?",
    fact: "One unread recap from the planning call. Pull out the tasks and who took them.",
    act: "Show action items",
    updated: "Lina books the room. Tom orders lunch. You send the invitations by Friday.",
    undo: "Back to recap",
    metric: ["1 note", "3 tasks"]
  },
  display: {
    title: "Display",
    type: "Type tool",
    task: "Tune the title.",
    fact: "The heading uses a light weight. Give the same letters a little more presence.",
    act: "Use bold",
    updated: "The specimen is now set at weight 800. Look at the space inside the g.",
    undo: "Use light",
    metric: ["350", "800"]
  },
  traffic: {
    title: "Traffic",
    type: "Weekly report",
    task: "Where did visits come from?",
    fact: "6,210 visits this week. Search brought in 2,605 of them. Compare the week before.",
    act: "See last week",
    updated: "5,400 visits. Search brought in 2,200 of them. Total visits grew 15% the following week.",
    undo: "See this week",
    metric: ["6,210", "5,400"]
  },
  shift: {
    title: "Shift",
    type: "Team rota",
    task: "Cover the late shift.",
    fact: "You open the shop at nine. Jules needs to leave early and offered to swap.",
    act: "Swap with Jules",
    updated: "Jules opens at nine. Your shift now starts at eleven and runs until closing.",
    undo: "Undo swap",
    metric: ["9 am", "11 am"]
  },
  stock: {
    title: "Stock",
    type: "Print inventory",
    task: "Pack the next order.",
    fact: "There are 48 prints in the studio. A new bookshop has ordered a dozen.",
    act: "Pack 12 prints",
    updated: "Twelve prints are ready for pickup. There are 36 left for the weekend market.",
    undo: "Unpack the order",
    metric: ["48 left", "36 left"]
  },
  "type-lab": {
    title: "Type lab",
    type: "Design tool",
    task: "Try a different voice.",
    fact: "The title uses the same sans serif as this page. See how a book face changes it.",
    act: "Try a serif",
    updated: "A serif gives the title more contrast. The original is still one tap away.",
    undo: "Use sans serif",
    metric: ["Sans", "Serif"]
  }
};
