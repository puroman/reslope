# Live

This module tells open readers that an artifact has a new version or new shared data.

- `channel.ts` delivers events by topic, also from other servers. After a lost connection it wakes
  every subscriber, because events may have been missed.
- `feed.ts` is one reader's stream. An event is only a hint: the feed asks `FeedSource` again what
  this reader may see now, and closes when that is nothing.

`src/lib/site-events.ts` connects the channel to PostgreSQL, and
`src/lib/application/site-version-events.ts` answers the feed's questions about access and versions.
