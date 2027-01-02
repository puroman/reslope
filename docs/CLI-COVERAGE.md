# What the command line covers

<!-- Made from cli/test/abilities.txt with "bun run generate:cli-coverage". Do not edit. -->

Everything you can do in Reslope, and the command that does it. "Not yet" means that the ability has no command, or that the command lacks a part of it.

| Area | Command | Only in a browser | Not yet |
| --- | ---: | ---: | ---: |
| Signing in and accounts | 20 | 2 | 0 |
| Publishing and editing | 33 | 0 | 0 |
| Templates | 8 | 0 | 0 |
| Finding and reading | 29 | 2 | 0 |
| Versions and status | 6 | 0 | 0 |
| Access to one artifact | 37 | 0 | 0 |
| Folders, pins, sharing defaults | 25 | 0 | 0 |
| Comments, likes, notifications | 26 | 0 | 0 |
| Shared data and live connectors | 23 | 0 | 0 |
| Workspaces | 14 | 0 | 0 |
| Running the server | 29 | 0 | 0 |
| Sites on their own host names | 124 | 0 | 0 |
| **All** | 374 | 4 | 0 |

## Signing in and accounts

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| Sign in on this machine (a person approves in the browser) | anyone | `reslope login` |  |
| Sign out, forget the stored token | anyone | `reslope logout` |  |
| End this sign-in on the server too | signed-in person | `reslope logout` | `reslope_sign_out` |
| Add powers to a sign-in for 30 days, to administer from the command line | signed-in person | `reslope login --allow` |  |
| End only these powers | signed-in person | `reslope logout --powers` |  |
| See who is signed in | anyone | `reslope whoami` | `reslope_connection` |
| See my upload and data limits | signed-in person | `reslope whoami` | `reslope_connection` |
| List connections on this machine | anyone | `reslope accounts list` |  |
| Switch the current connection | anyone | `reslope accounts use` |  |
| Remove a connection | anyone | `reslope accounts remove` |  |
| See the server's name, version, sign-in options | anyone | `reslope server info` | `reslope_server_info` |
| List my personal tokens, with last use | signed-in person | `reslope tokens list` | `reslope_tokens` |
| Revoke a personal token | signed-in person | `reslope tokens revoke --yes --dry-run` | `reslope_token_revoke` |
| Create a named personal token for another program | signed-in person | `reslope tokens create --out` | `reslope_sign_in_start`, `reslope_sign_in_poll`, `reslope_token_create` |
| Create a token that can only read, for another program | signed-in person | `reslope tokens create --read-only` | `reslope_token_create` |
| Sign in on this machine so that it can only read | signed-in person | `reslope login --read-only` |  |
| List connected apps and what they may do | signed-in person | `reslope apps list` | `reslope_connected_apps` |
| Disconnect an app | signed-in person | `reslope apps disconnect --yes --dry-run` | `reslope_disconnect_app` |
| Approve a new device or command line | signed-in person | `reslope tokens approve --yes --dry-run` | `reslope_sign_in_approve` |
| Sign in at the identity provider | signed-in person | Only in a browser |  |
| Allow or refuse an app that asks for access | signed-in person | `reslope apps approve --yes --decline --dry-run` | `reslope_app_review`, `reslope_app_decide` |
| Claim artifacts that were made in a browser before signing in | signed-in person | Only in a browser |  |

## Publishing and editing

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| Publish a file, folder, ZIP or HTML from stdin | author | `reslope publish` | `reslope_publish`, `reslope_upload_start`, `reslope_upload_write` |
| Publish with tags and a card in the same call | author | `reslope publish --tag --card --card-png --card-html` | `reslope_publish` |
| Publish straight into a folder | author | `reslope publish --folder` |  |
| Publish without an account, keep the proof, claim it after signing in | anyone | `reslope publish --anonymous`, `reslope claim` | `reslope_claim_list`, `reslope_claim` |
| List and edit what I published without an account | anyone | `reslope find --anonymous`, `reslope edit --anonymous` | `reslope_find` |
| Replace the content as a new version | author | `reslope update` | `reslope_update` |
| Edit one file (replacement or patch) | author | `reslope edit` | `reslope_edit` |
| Edit on top of an earlier version | author | `reslope edit --from-version` |  |
| Change declared capabilities | author | `reslope update --capabilities` | `reslope_update`, `reslope_edit` |
| Publish into a chosen workspace | author | `reslope --tenant` | `reslope_publish` |
| Keep a folder linked: push, pull, status | author | `reslope push`, `reslope pull`, `reslope status` |  |
| Recover a publication by its operation key | author | `reslope publish --operation-key` | `reslope_operation_status` |
| Look up the result of an operation key | author | `reslope uploads operation KEY` | `reslope_operation_status` |
| List my open uploads | author | `reslope uploads list` | `reslope_upload_list` |
| List my uploads and their failures | author | `reslope uploads list` | `reslope_upload_list` |
| See one upload | author | `reslope uploads status ID` | `reslope_upload_status` |
| Retry a failed upload without sending it again | author | `reslope uploads retry ID` | `reslope_upload_retry` |
| Cancel an unfinished upload | author | `reslope uploads cancel ID` | `reslope_upload_cancel` |
| Hand an upload to another machine (one-time ticket) | author | `reslope uploads handoff ARCHIVE_NAME`, `reslope uploads publish ID` | `reslope_upload_link`, `reslope_upload_start` |
| Rename, set the description | author | `reslope set` | `reslope_update` |
| Show and replace tags | author | `reslope tags` | `reslope_tags` |
| Show, set and clear the feed card | author | `reslope preview` | `reslope_set_preview` |
| Delete an artifact | owner | `reslope delete` | `reslope_delete` |
| Save a copy as my own artifact | reader | `reslope fork` | `reslope_fork` |
| Copy a chosen version, or copy including its shared data | reader | `reslope fork --version-id --with-data` | `reslope_fork` |
| See whether data can be copied, and how much | reader | `reslope fork --check` | `reslope_fork_options` |
| Allow or forbid copying the data | owner | `reslope set --data-copy` | `reslope_set_data_copy` |
| Transfer an artifact to another member | owner | `reslope transfer SLUG --to EMAIL` | `reslope_transfer_ownership` |
| Read the publishing guide | author | `reslope skill` | `reslope_guide` |
| Get the agent skill, editor rule or project instructions as files | author | `reslope setup agent --write --out --user --project --dry-run --force` |  |
| Get the set-up for connecting an agent | anyone | `reslope setup mcp` |  |
| See every command with its arguments and options, also as data | anyone | `reslope help` |  |
| Give an agent on this machine the agent tools | author | `reslope mcp` |  |

## Templates

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| Find starters by task, format, audience or capability | reader | `reslope templates search --scope --kind --capability --limit --offset` | `reslope_template_search` |
| Inspect the pinned files and customization notes | reader | `reslope templates show` | `reslope_template_get` |
| Make a separate private artifact from a template | author | `reslope templates use --request-id` | `reslope_template_use` |
| Review files and embedded data before saving a template | owner | `reslope templates source`, `reslope read`, `reslope export` | `reslope_template_source` |
| Save a personal template from a reviewed version | owner | `reslope templates save --version-id --confirm-files --request-id` | `reslope_template_save` |
| Publish a separate template snapshot for the workspace | workspace admin | `reslope templates save --scope --confirm-files` | `reslope_template_save` |
| Edit template metadata and task aliases | owner or workspace admin | `reslope templates update --alias --instructions` | `reslope_template_update` |
| Remove a template and revoke its workspace grant | owner or workspace admin | `reslope templates delete --yes` | `reslope_template_delete` |

## Finding and reading

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| List my artifacts | reader | `reslope find` | `reslope_find` |
| List public artifacts | reader | `reslope find --public` | `reslope_find` |
| Search text, titles and tags | reader | `reslope find` | `reslope_find` |
| Search without retired and replaced work, or include drafts of others | reader | `reslope find --current`, `reslope find --drafts` | `reslope_find` |
| Filter by kind, folder, unfiled or pinned; sort by title | reader | `reslope find --kind --folder --unfiled --pinned --sort` |  |
| List what others share with me | reader | `reslope find --shared-with-me` |  |
| List what I share, or keep private | reader | `reslope find --shared`, `reslope find --private` |  |
| Find drafts and retired artifacts in my library | reader | `reslope find --drafts --retired` |  |
| Find work marked as a template | reader | `reslope find --tag` | `reslope_templates` |
| List tags in use | reader | `reslope tags` | `reslope_tags` |
| Inspect one artifact: kind, version, files, status | reader | `reslope info` | `reslope_get_artifact` |
| Inspect an earlier version: its files and details | reader | `reslope info --version-id` | `reslope_get_artifact` |
| Read the text or one file | reader | `reslope read` | `reslope_read` |
| Show the outline | reader | `reslope outline` |  |
| Search inside one artifact | reader | `reslope grep` | `reslope_grep` |
| Download a version as ZIP, or its manifest | reader | `reslope export` | `reslope_export` |
| Download a public artifact without signing in | reader | `reslope export` |  |
| Download the original file byte for byte | reader | `reslope export --original` | `reslope_export` |
| Download a version together with its data | editor | `reslope export --with-data` |  |
| Save the picture of an artifact, to look at it without a browser | reader | `reslope preview --save` |  |
| Save the picture that chats show for a link | reader | `reslope preview --save --for` |  |
| Open an artifact or version in the browser, or print its address | reader | `reslope open --version-id --print` |  |
| Get a temporary address that shows one version without signing in | reader | `reslope preview-url --version-id --binding` | `reslope_preview_address` |
| Read through a share link | reader | `reslope --share-token` | `reslope_read` |
| Open a share link from its address alone: what it is, what it allows | reader | `reslope info ADDRESS` | `reslope_open_share` |
| Read through a passcode (main link or share link) | reader | `reslope info --passcode-file`, `reslope read --passcode-file`, `reslope export --passcode-file`, `reslope pull --passcode-file`, `reslope comments list --passcode-file` | `reslope_unlock` |
| List a shared folder or library by its link | reader | `reslope find --collection` | `reslope_collection` |
| Wait for a new version, or for a change of the data | reader | `reslope versions wait --after --data --timeout` | `reslope_wait` |
| What may I do with this artifact, and why | reader | `reslope access explain` | `reslope_access_explain` |
| Look at an artifact with the eyes: full screen, phone size, side by side | signed-in person | Only in a browser |  |
| Browser-only habits: theme, grid or list, recently viewed, unsent drafts | signed-in person | Only in a browser |  |

## Versions and status

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| List versions with the current and official one | reader | `reslope versions list` | `reslope_get_artifact` |
| See who made each version | reader | `reslope versions list` |  |
| Restore an earlier version | editor | `reslope versions restore` | `reslope_restore_version` |
| Set or clear the official version | editor | `reslope versions official` | `reslope_set_official`, `reslope_clear_official` |
| Compare two versions | reader | `reslope versions diff --stat` |  |
| Draft, retired, superseded, active again | editor | `reslope lifecycle set` | `reslope_set_lifecycle` |

## Access to one artifact

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| See and set who can open the main link | editor | `reslope access` | `reslope_get_visibility`, `reslope_set_visibility` |
| Let viewers edit, view only, or inherit | editor | `reslope access --viewers` | `reslope_set_visibility` |
| Open to every signed-in person, not only the workspace | editor | `reslope access set --audience` | `reslope_set_main_sharing`, `reslope_sharing_batch` |
| Protect the main link with a passcode | editor | `reslope access set --audience --out --show-passcode` | `reslope_set_main_sharing` |
| Read the main passcode again | editor | `reslope access passcode --out --show-passcode` | `reslope_get_main_sharing` |
| Replace the main passcode | editor | `reslope access passcode --reset --yes --dry-run` | `reslope_set_main_sharing` |
| Turn comments on or off for one artifact | editor | `reslope comments policy` | `reslope_set_comment_settings` |
| Choose who may comment: signed-in readers or members | editor | `reslope comments policy` | `reslope_get_comment_settings`, `reslope_set_comment_settings` |
| See where the current access comes from | editor | `reslope access show` | `reslope_get_main_sharing`, `reslope_sharing_summary` |
| Follow the folder or default sharing again | editor | `reslope access follow --yes --dry-run` | `reslope_set_main_sharing` |
| Stop all sharing at once | owner | `reslope access stop --yes --dry-run` | `reslope_set_main_sharing` |
| See who has access | editor | `reslope access people` | `reslope_access_people` |
| Give a person a role | editor | `reslope access grant --to --role --yes --dry-run` | `reslope_access_grant`, `reslope_access_candidates` |
| Give the workspace or everyone a role | editor | `reslope access grant --to --role` | `reslope_access_grant` |
| Appoint an artifact administrator | owner | `reslope access grant --role` | `reslope_access_grant` |
| Change a role | editor | `reslope access grant --role` | `reslope_access_people`, `reslope_access_grant` |
| Remove a role | editor | `reslope access revoke --from --yes --dry-run` | `reslope_access_people`, `reslope_access_revoke` |
| List the roles I can give | editor | `reslope access roles` | `reslope_access_roles` |
| List what I can manage | editor | `reslope access managed` | `reslope_access_managed` |
| See and change who can open someone else's artifact, with a recorded reason | workspace admin | `reslope admin artifacts access show --reason --cursor`, `reslope admin artifacts access set --audience --comments --viewers --out --show-passcode`, `reslope admin artifacts access passcode --reset --out --show-passcode`, `reslope admin artifacts access follow`, `reslope admin artifacts access stop`, `reslope admin artifacts access grant --to --role`, `reslope admin artifacts access revoke --from`, `reslope admin artifacts access links list`, `reslope admin artifacts access links create`, `reslope admin artifacts access links update`, `reslope admin artifacts access links revoke` |  |
| Look up a person by name or address | signed-in person | `reslope people search` | `reslope_people_search` |
| Invite someone to use one private app | editor | `reslope access app invite` | `reslope_app_invite` |
| List invited people and revoke app access | editor | `reslope access app list`, `reslope access app revoke` | `reslope_get_main_sharing`, `reslope_app_end` |
| Accept an app invitation or leave the app | signed-in person | `reslope access app join`, `reslope access app leave` | `reslope_app_join`, `reslope_app_end` |
| List separate links | editor | `reslope access links list` | `reslope_get_artifact` |
| Create a separate link (audience, mode, expiry, version, label) | editor | `reslope access links create` | `reslope_share` |
| Invite people when creating a link | editor | `reslope access links create --to` | `reslope_share_invite` |
| Rename a link | editor | `reslope access links update --label` | `reslope_update_share` |
| Change who can open a link | editor | `reslope access links update --policy` | `reslope_update_share` |
| Change view, comment or edit on a link | editor | `reslope access links update --mode` | `reslope_update_share` |
| Change or remove the expiry of a link | editor | `reslope access links update --expires` | `reslope_update_share` |
| Fix a link to one version, or let it follow the newest | editor | `reslope access links update --version-id` | `reslope_update_share` |
| Change the passcode of a link | editor | `reslope access links update --new-passcode` | `reslope_update_share` |
| Add or remove people on a link | editor | `reslope access links update --add --remove` | `reslope_share_invite`, `reslope_share_uninvite`, `reslope_update_share` |
| Revoke a link | editor | `reslope access links revoke` | `reslope_revoke_share` |
| See who opened an artifact, and how often | editor | `reslope views` | `reslope_views` |
| See what administrators did to an artifact | editor | `reslope audit` | `reslope_admin_activity` |

## Folders, pins, sharing defaults

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| Prepare a personal shortcut to an artifact | signed-in person | `reslope shortcuts prepare` | `reslope_shortcut_prepare` |
| See what a personal shortcut opens now | signed-in person | `reslope shortcuts resolve` | `reslope_shortcut_resolve` |
| List folders | signed-in person | `reslope folders list` | `reslope_folders` |
| Move an artifact to a folder | signed-in person | `reslope set --folder` | `reslope_move` |
| Create a folder | signed-in person | `reslope folders create` | `reslope_folder_create` |
| Rename a folder | signed-in person | `reslope folders rename` |  |
| Show and replace the tags of a folder | signed-in person | `reslope folders tags --clear` | `reslope_tags` |
| Find folders by tag | signed-in person | `reslope folders list --tag` | `reslope_folders` |
| Delete a folder | signed-in person | `reslope folders delete --yes --dry-run` | `reslope_folder_delete` |
| Restore folders from a file | signed-in person | `reslope folders import --dry-run` | `reslope_folder_import` |
| Save folders and what is in them to a file | signed-in person | `reslope folders export --out` |  |
| List pinned artifacts | signed-in person | `reslope pins list` | `reslope_pins` |
| Pin or unpin | signed-in person | `reslope pins add`, `reslope pins remove` | `reslope_pin`, `reslope_unpin` |
| See my sharing defaults and where they come from | signed-in person | `reslope defaults show` | `reslope_sharing_defaults` |
| Set or clear my default audience and comments | signed-in person | `reslope defaults set --audience --comments --yes --dry-run`, `reslope defaults clear` | `reslope_set_sharing_defaults` |
| See which folders are shared | signed-in person | `reslope folders list` | `reslope_sharing_summary` |
| See how a folder or the library is shared, and its link | signed-in person | `reslope folders sharing` | `reslope_sharing_scope` |
| Share a folder or the library, with a preview first | signed-in person | `reslope folders share --audience --comments --yes --dry-run` | `reslope_set_sharing_scope` |
| Stop sharing a folder or the library | signed-in person | `reslope folders unshare --yes --dry-run` | `reslope_set_sharing_scope` |
| Delete a shared folder | signed-in person | `reslope folders delete --yes --dry-run` | `reslope_set_sharing_scope` |
| Move artifacts when sharing changes with the move | signed-in person | `reslope set --folder --confirm --dry-run` | `reslope_sharing_move` |
| Change access or comments of several artifacts at once | signed-in person | `reslope access set --audience --comments --yes --dry-run` | `reslope_sharing_batch` |
| See how several artifacts are shared, in one call | signed-in person | `reslope access show` | `reslope_sharing_summary` |
| Show or hide several artifacts in Discover | signed-in person | `reslope access set --discover --no-discover` | `reslope_sharing_batch` |
| Move or delete several artifacts at once | signed-in person | `reslope set SLUG... --folder`, `reslope delete SLUG... --yes --dry-run` |  |

## Comments, likes, notifications

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| List comments | reader | `reslope comments list` | `reslope_comments_list`, `reslope_feedback` |
| Search comments, or only those I took part in | reader | `reslope comments list --query --participated` | `reslope_comments_list` |
| Filter comments: unread, mentions me, answered, by author, over all links | reader | `reslope comments list --unread --mentioned --answered --author` |  |
| Count comments, by place, author and version | reader | `reslope comments summary` | `reslope_comments_summary` |
| What may I do in this discussion | reader | `reslope access explain` | `reslope_comments_summary` |
| Collect open comments as one request for an agent | author | `reslope comments handoff --limit` | `reslope_feedback` |
| Read a thread | reader | `reslope comments read` | `reslope_comment_read` |
| Read the exact context of a comment | reader | `reslope comments context` | `reslope_comment_context` |
| Download an image from a comment | reader | `reslope comments image --out --force` | `reslope_comment_image` |
| Start a thread | reader | `reslope comments add --file --request-id --share-id` | `reslope_comment_add` |
| Comment on an exact place: a quote or a point in a picture | reader | `reslope comments add --quote --at` | `reslope_comment_add` |
| Reply | reader | `reslope comments reply --request-id` | `reslope_comment_result` |
| Edit my message | reader | `reslope comments edit` | `reslope_comment_edit` |
| Delete a message | reader | `reslope comments delete --yes --dry-run` | `reslope_comment_delete` |
| Resolve or reopen a thread | reader | `reslope comments resolve`, `reslope comments reopen` | `reslope_comment_status` |
| Link the version that answers a comment | editor | `reslope comments result --version-id --clear` | `reslope_comment_result`, `reslope_comment_options` |
| Attach or discard an image | reader | `reslope comments add --image`, `reslope comments reply --image` | `reslope_comment_image_add`, `reslope_comment_image_discard` |
| React to a message | reader | `reslope comments react --remove` | `reslope_comment_react` |
| Follow or unfollow a thread | reader | `reslope comments follow`, `reslope comments unfollow` | `reslope_comment_follow`, `reslope_comment_options` |
| See unread comments, mark them read | reader | `reslope comments unread`, `reslope comments mark-read` | `reslope_comments_unread`, `reslope_comments_mark_read` |
| Find people to mention | reader | `reslope comments add --mention`, `reslope comments reply --mention` | `reslope_comment_people` |
| Like or unlike, see likes | reader | `reslope like`, `reslope unlike`, `reslope likes` | `reslope_likes`, `reslope_like` |
| See versions, likes and comments as one history | reader | `reslope activity --limit` |  |
| Read my notifications | signed-in person | `reslope notifications list --unread --limit --cursor` | `reslope_notifications_list` |
| See where a notification leads | signed-in person | `reslope notifications show` | `reslope_notification_target` |
| Mark notifications read | signed-in person | `reslope notifications mark-read --all` | `reslope_notifications_mark_read` |

## Shared data and live connectors

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| Discover named artifact actions and their inputs | signed-in person | `reslope actions ls` | `reslope_actions_list` |
| Run a named artifact action | signed-in person | `reslope actions run --input --operation-key` | `reslope_action_run` |
| List collections, limits and rules | reader | `reslope data ls` | `reslope_data_read` |
| Get, list and query documents | reader | `reslope data get`, `reslope data query` | `reslope_data_read` |
| Look up the people behind the data | reader | `reslope data profiles` | `reslope_data_read` |
| See what an app lets me do there, and who its people are | reader | `reslope data runtime` | `reslope_data_runtime` |
| Review, export, share, withdraw or delete my own private records in an app | signed-in person | `reslope data personal --export --share --withdraw --delete --delete-all --yes --dry-run` | `reslope_data_personal` |
| Create or replace a document | writer | `reslope data set` | `reslope_data_write` |
| Update some fields, or replace text in a field | writer | `reslope data update --field --old --new` | `reslope_data_write` |
| Delete a document | writer | `reslope data delete --yes --dry-run` | `reslope_data_write` |
| Write several changes as one | writer | `reslope data batch --yes --dry-run` | `reslope_data_write` |
| Reserve a document for a time | writer | `reslope data acquire --for` |  |
| Import JSON or JSONL | writer | `reslope data import` |  |
| Export as SQLite or JSON | editor | `reslope data export` | `reslope_data_export` |
| List and restore earlier states | editor | `reslope data snapshots`, `reslope data restore` | `reslope_data_history`, `reslope_data_restore` |
| See when the data last changed | reader | `reslope data ls` | `reslope_data_history` |
| See connector state | editor | `reslope connectors status` | `reslope_connector_status` |
| See the full connector declaration before approval | editor | `reslope connectors show` | `reslope_connector_status` |
| Run an approved connector | editor | `reslope connectors run` | `reslope_connector_run` |
| Remove a connector's key or connection | owner | `reslope connectors disconnect --yes --dry-run` | `reslope_connector_disconnect` |
| Store or replace a connector's key (this also approves it) | owner | `reslope connectors set-key --key-file --yes --dry-run` | `reslope_connector_set_key` |
| Approve a new or changed connector | owner | `reslope connectors approve --yes --dry-run` | `reslope_connector_approve` |
| Connect Google Docs or Linear (consent at the provider) | owner | `reslope connectors connect` | `reslope_connector_connect` |

## Workspaces

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| List my workspaces | member | `reslope workspace list` | `reslope_workspaces` |
| See a workspace: artifacts, latest records | workspace admin | `reslope workspace show` | `reslope_workspace_get` |
| Find an artifact in the workspace | workspace admin | `reslope workspace artifacts --query --cursor` | `reslope_workspace_artifacts` |
| Rename a workspace | workspace admin | `reslope workspace rename`, `reslope admin apply` | `reslope_workspace_update` |
| List members and what blocks their removal | workspace admin | `reslope workspace members list`, `reslope admin export`, `reslope admin diff` | `reslope_workspace_members` |
| Add a member | workspace admin | `reslope workspace members add`, `reslope admin apply` | `reslope_workspace_member_set` |
| Change a member's role | workspace admin | `reslope workspace members set --role`, `reslope admin apply` | `reslope_workspace_member_set` |
| Remove a member | workspace admin | `reslope workspace members remove`, `reslope admin apply --prune` | `reslope_workspace_member_set` |
| See the workspace's sharing defaults | workspace admin | `reslope workspace defaults show` | `reslope_workspace_defaults` |
| Set the default audience and comments | workspace admin | `reslope workspace defaults set --audience --comments --yes --dry-run` | `reslope_workspace_defaults_set` |
| See and set whether viewers may edit, or follow the server | workspace admin | `reslope workspace defaults show`, `reslope workspace defaults set --viewers` | `reslope_workspace_defaults`, `reslope_workspace_defaults_set` |
| Check whether an identifier is free | server admin | `reslope workspace create --dry-run` | `reslope_admin_read` |
| Create a workspace with its first administrator | server admin | `reslope workspace create --admin`, `reslope admin apply` | `reslope_workspace_create` |
| Disable or enable a workspace | server admin | `reslope workspace disable`, `reslope workspace enable`, `reslope admin apply` | `reslope_workspace_update` |

## Running the server

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| Overview: accounts, artifacts, storage, warnings, runtime | server admin | `reslope admin status` | `reslope_admin_read` |
| Read the administrator log | server admin | `reslope admin log` | `reslope_admin_read` |
| Find accounts, with storage and workspaces | server admin | `reslope admin users list` | `reslope_admin_read` |
| Disable an account, with a reason | server admin | `reslope admin users disable --reason` | `reslope_admin_user_update` |
| Enable an account | server admin | `reslope admin users enable` | `reslope_admin_user_update` |
| Change an account's default workspace | server admin | `reslope admin users set-workspace` | `reslope_admin_user_update` |
| Find any artifact: live, taken down, deleted, anonymous | server admin | `reslope admin artifacts list --state --without-owner --owner` | `reslope_admin_read` |
| Take an artifact down, with a reason | server admin | `reslope admin artifacts take-down --reason` | `reslope_admin_artifact_update` |
| Bring a taken-down artifact back | server admin | `reslope admin artifacts restore` | `reslope_admin_artifact_update` |
| Delete any artifact, with a reason | server admin | `reslope admin artifacts delete --reason` | `reslope_admin_artifact_update` |
| Recover a deleted artifact | server admin | `reslope admin artifacts undelete` | `reslope_admin_artifact_update` |
| Give an ownerless artifact an owner | server admin | `reslope admin artifacts set-owner` | `reslope_admin_artifact_update` |
| Download any artifact with a recorded reason | server admin | `reslope admin artifacts export --reason --version-id --out` | `reslope_admin_artifact_read` |
| List the versions of any artifact with a recorded reason | server admin | `reslope admin artifacts versions --reason` | `reslope_admin_artifact_read` |
| See and change who can open any artifact with a recorded reason | server admin | `reslope admin artifacts access show --reason --cursor`, `reslope admin artifacts access set --audience --comments --viewers --out --show-passcode`, `reslope admin artifacts access passcode --reset --out --show-passcode`, `reslope admin artifacts access follow`, `reslope admin artifacts access stop`, `reslope admin artifacts access grant --to --role`, `reslope admin artifacts access revoke --from`, `reslope admin artifacts access links list`, `reslope admin artifacts access links create`, `reslope admin artifacts access links update`, `reslope admin artifacts access links revoke` | `reslope_admin_artifact_read`, `reslope_admin_artifact_access` |
| Read the live settings and where each value comes from | server admin | `reslope admin config get`, `reslope admin export`, `reslope admin diff` | `reslope_admin_read` |
| Change live settings, or return one to the environment value | server admin | `reslope admin config set`, `reslope admin config unset`, `reslope admin apply` | `reslope_admin_settings_set` |
| See the age of the preview key | server admin | `reslope admin preview-key status` | `reslope_admin_read` |
| Replace the preview key | server admin | `reslope admin preview-key rotate` | `reslope_admin_preview_key_rotate` |
| List tag groups with their labels | server admin | `reslope admin tag-groups list`, `reslope admin export`, `reslope admin diff` | `reslope_admin_read` |
| Add a tag group | server admin | `reslope admin tag-groups add`, `reslope admin apply` | `reslope_admin_tag_group` |
| Remove a tag group | server admin | `reslope admin tag-groups remove`, `reslope admin apply --prune` | `reslope_admin_tag_group` |
| Run maintenance: purge deleted | server admin | `reslope admin maintenance run` | `reslope_admin_maintenance` |
| Run maintenance: expire unclaimed | server admin | `reslope admin maintenance run` | `reslope_admin_maintenance` |
| Run maintenance: prune the audit log | server admin | `reslope admin maintenance run` | `reslope_admin_maintenance` |
| Run maintenance: sweep uploads | server admin | `reslope admin maintenance run` | `reslope_admin_maintenance` |
| Run maintenance: index text | server admin | `reslope admin maintenance run` | `reslope_admin_maintenance` |
| Find unused stored files, then remove them | server admin | `reslope admin maintenance run --dry-run` | `reslope_admin_maintenance` |
| Check that the server is up and ready | server admin | `reslope server info --check` |  |

## Sites on their own host names

| Ability | Who | Command | Agent tool |
| --- | --- | --- | --- |
| Exchange a token of the sign-in provider, made for this purpose, for the management credential of your own account | anyone | `reslope grants credential create` | `reslope_sites_write` |
| End the management credential that sends this request | site owner | `reslope grants credential revoke` | `reslope_sites_write` |
| Give an agent a restricted token for listed artifacts, host names and scopes | site owner | `reslope grants create` | `reslope_sites_write` |
| List your agent grants and what each one may do | site owner | `reslope grants list` | `reslope_sites_read` |
| Change the scopes, artifacts, host names, limits or end of a grant | site owner | `reslope grants update` | `reslope_sites_write` |
| End a grant at once | site owner | `reslope grants revoke` | `reslope_sites_write` |
| End a grant and take back what it published | site owner | `reslope grants recover` | `reslope_sites_write` |
| Give the same rights to an app that is already connected, such as an MCP client | site owner | `reslope grants connect` | `reslope_sites_write` |
| List the agent grants of every account on this server | server admin | `reslope admin grants list` | `reslope_sites_read` |
| End anybody's agent grant as a safety action | server admin | `reslope admin grants revoke` | `reslope_sites_write` |
| Read what was changed on your sites, by whom and with which credential, including refused attempts | site owner | `reslope sites audit` | `reslope_sites_read` |
| Show whether publications of this site need a second approval | site owner | `reslope sites policy show` | `reslope_sites_read` |
| Turn the second approval for publications of this site on or off | site owner | `reslope sites policy set` | `reslope_sites_write` |
| Show the policy of this server for sites: same-site host names and the default for second approvals | server admin | `reslope admin sites-policy show` | `reslope_sites_read` |
| Change the policy of this server for sites | server admin | `reslope admin sites-policy set` | `reslope_sites_write` |
| Add a domain or a pattern such as *.sites.example.com to the pool | server admin | `reslope admin domains add` | `reslope_sites_write` |
| List the domains of the pool with their DNS record, their state and their host names | server admin | `reslope admin domains list` | `reslope_sites_read` |
| Look the DNS record up now and trust the domain if it is there | server admin | `reslope admin domains verify` | `reslope_sites_write` |
| Stop trusting a domain at once | server admin | `reslope admin domains suspend` | `reslope_sites_write` |
| Trust a suspended domain again after a successful DNS check | server admin | `reslope admin domains restore` | `reslope_sites_write` |
| Remove a domain from the pool | server admin | `reslope admin domains remove` | `reslope_sites_write` |
| Let a host name that served another artifact be bound to this one, once, within 24 hours | server admin | `reslope admin domains unlock-reuse` | `reslope_sites_write` |
| Show the certificate that this server presents for a host name, before or after its DNS moves | server admin | `reslope admin domains certificate` | `reslope_sites_read` |
| Ask the web server in front for the certificate of a bound host name now, before its first visitor | server admin | `reslope admin domains issue-certificate` | `reslope_sites_write` |
| List the workspaces of Reslope Cloud with their address, their use and their quotas | server admin | `reslope admin workspaces list` | `reslope_sites_read` |
| Show one workspace of Reslope Cloud: its address, its administrators, its use of this month and its quotas | server admin | `reslope admin workspaces show` | `reslope_sites_read` |
| Make a workspace on Reslope Cloud with its own address and its first administrator | server admin | `reslope admin workspaces create` | `reslope_sites_write` |
| Rename a workspace of Reslope Cloud or change its quotas | server admin | `reslope admin workspaces update` | `reslope_sites_write` |
| Close a workspace at once | server admin | `reslope admin workspaces suspend` | `reslope_sites_write` |
| Open a suspended workspace again | server admin | `reslope admin workspaces restore` | `reslope_sites_write` |
| Take one artifact of any workspace down at once, with each of its host names and shares | server admin | `reslope admin workspaces suspend-site` | `reslope_sites_write` |
| Put an artifact back that was taken down | server admin | `reslope admin workspaces restore-site` | `reslope_sites_write` |
| Show the quotas that every workspace starts with, and whether new sites wait for a review | server admin | `reslope admin workspaces policy show` | `reslope_sites_read` |
| Change the quotas that every workspace starts with, and whether the first publication of a new site waits for a review | server admin | `reslope admin workspaces policy set` | `reslope_sites_write` |
| List the new sites that wait for the review of this server | server admin | `reslope admin workspaces new-sites` | `reslope_sites_read` |
| Show where anybody can report abuse of a site on this server | anyone | `reslope reports contact` | `reslope_sites_read` |
| Report phishing, malware or other abuse of a site on this server | anyone | `reslope reports create` | `reslope_sites_write` |
| List the reports of abuse, the open ones first | server admin | `reslope reports list` | `reslope_sites_read` |
| Close a report of abuse with what was decided | server admin | `reslope reports close` | `reslope_sites_write` |
| List the plugins of this server with what each may do and which sites use it | server admin | `reslope admin plugins list` | `reslope_sites_read` |
| Show one plugin with its settings and its code | server admin | `reslope admin plugins show` | `reslope_sites_read` |
| Install a plugin or a new version of it from one JavaScript file | server admin | `reslope admin plugins install` | `reslope_sites_write` |
| Let sites use a plugin, and allow exactly what it asks for | server admin | `reslope admin plugins enable` | `reslope_sites_write` |
| Switch a plugin off on every site at once | server admin | `reslope admin plugins disable` | `reslope_sites_write` |
| Change settings of a plugin | server admin | `reslope admin plugins configure` | `reslope_sites_write` |
| Remove a plugin with its settings | server admin | `reslope admin plugins remove` | `reslope_sites_write` |
| List your sites with their host names, what each serves, and why one is offline | site owner | `reslope sites list` | `reslope_sites_read` |
| Read the JSON Schema of reslope.site.json, the file with the rules of a site | anyone | `reslope sites schema` | `reslope_sites_read` |
| Create a site from your files, or from a small starter | site owner | `reslope sites create` | `reslope_sites_write` |
| Show a site: its latest and its official version, who can open it, its rules, collections and host names | site owner | `reslope sites show` | `reslope_sites_read` |
| List the files of a version | site owner | `reslope sites files list` | `reslope_sites_read` |
| Read one file of a version, as text or as base64 | site owner | `reslope sites files get` | `reslope_sites_read` |
| Save a new version made of exactly these files | site owner | `reslope sites upload` | `reslope_sites_write` |
| Save a new version with some files added, replaced or deleted | site owner | `reslope sites files update` | `reslope_sites_write` |
| Check the rules of a version, or of your changes to it, without saving anything | site owner | `reslope sites validate` | `reslope_sites_write` |
| Compare a site with the website that it takes the place of: status, type, title, canonical address and content of every address | site owner | `reslope sites compare` | `reslope_sites_write` |
| Make one exact version the official one | site owner | `reslope sites publish` | `reslope_sites_write` |
| Clear the official version | site owner | `reslope sites unpublish` | `reslope_sites_write` |
| Open the main link of a site to everybody, or close it | site owner | `reslope sites access` | `reslope_sites_write` |
| Show the icon of a site and where it comes from: the setting, the official version or this server | site owner | `reslope sites icon show` | `reslope_sites_read` |
| Set the icon of a site on all its addresses at once | site owner | `reslope sites icon set` | `reslope_sites_write` |
| Remove the icon that was set | site owner | `reslope sites icon remove` | `reslope_sites_write` |
| List every change that visitors saw: versions, records and who published them | site owner | `reslope sites history` | `reslope_sites_read` |
| Go back to an earlier published version, and to the records of that moment if you ask for them | site owner | `reslope sites rollback` | `reslope_sites_write` |
| List the records of a site with their drafts and what is published | site owner | `reslope sites records list` | `reslope_sites_read` |
| Read a record: its latest draft, or the revision that you name | site owner | `reslope sites records get` | `reslope_sites_read` |
| Write a new record, such as an article | site owner | `reslope sites records create` | `reslope_sites_write` |
| Save a new draft of a record | site owner | `reslope sites records save` | `reslope_sites_write` |
| Write up to 200 records at once | site owner | `reslope sites records import` | `reslope_sites_write` |
| Show one exact revision to visitors, now or at a time | site owner | `reslope sites records publish` | `reslope_sites_write` |
| Take a record away from visitors | site owner | `reslope sites records unpublish` | `reslope_sites_write` |
| Unpublish a record and put it away | site owner | `reslope sites records archive` | `reslope_sites_write` |
| Delete a record with its history | site owner | `reslope sites records delete` | `reslope_sites_write` |
| List the revisions of a record, newest first | site owner | `reslope sites records history` | `reslope_sites_read` |
| Make a new draft from an earlier revision | site owner | `reslope sites records restore` | `reslope_sites_write` |
| Publish an earlier published revision again | site owner | `reslope sites records rollback` | `reslope_sites_write` |
| List the planned publications of a site and what became of them | site owner | `reslope sites records plans` | `reslope_sites_read` |
| Cancel the planned publication of a record | site owner | `reslope sites records unplan` | `reslope_sites_write` |
| Free an earlier slug of a record, so that another record can have it | site owner | `reslope sites records release-slug` | `reslope_sites_write` |
| List the collections that moved from artifact data into records, and read the copy that was kept | site owner | `reslope sites records copies` | `reslope_sites_read` |
| Delete the kept copy of a collection that moved into records | site owner | `reslope sites records delete-copy` | `reslope_sites_write` |
| Add a picture or a document to the media store of a site | site owner | `reslope sites media upload` | `reslope_sites_write` |
| List the media store of a site | site owner | `reslope sites media list` | `reslope_sites_read` |
| Show one object with its sizes and the published content that shows it | site owner | `reslope sites media show` | `reslope_sites_read` |
| Read the file of an object as base64 | site owner | `reslope sites media read` | `reslope_sites_read` |
| Change the description of an object that is not published | site owner | `reslope sites media update` | `reslope_sites_write` |
| Add a new object in place of another | site owner | `reslope sites media replace` | `reslope_sites_write` |
| Delete an object and its file | site owner | `reslope sites media delete` | `reslope_sites_write` |
| Read all records and the list of the media store as one JSON document, to copy or keep | site owner | `reslope sites content export` | `reslope_sites_read` |
| Write the records and media of an export into this site, as drafts unless you publish them | site owner | `reslope sites content import` | `reslope_sites_write` |
| Ask for the approval of one exact version, or of one exact revision of a record | site owner | `reslope sites reviews submit` | `reslope_sites_write` |
| Take back a request for approval that nobody has answered | site owner | `reslope sites reviews withdraw` | `reslope_sites_write` |
| List what waits for an approval, and what was approved or rejected | site owner | `reslope sites reviews list` | `reslope_sites_read` |
| Show what would change for visitors: the files of a version or the fields of a revision, beside what is live now | site owner | `reslope sites reviews compare` | `reslope_sites_read` |
| Approve or reject one exact version or revision | site owner | `reslope sites reviews decide` | `reslope_sites_write` |
| Comment on a record, on one of its fields or on words in it, or answer a comment | site owner | `reslope sites comments create` | `reslope_sites_write` |
| List the comments on the records of a site, each with its answers | site owner | `reslope sites comments list` | `reslope_sites_read` |
| Close a comment, and name the revision that settled it | site owner | `reslope sites comments resolve` | `reslope_sites_write` |
| Make a private preview of drafts | site owner | `reslope sites previews create` | `reslope_sites_write` |
| List the previews of a site that can still be used | site owner | `reslope sites previews list` | `reslope_sites_read` |
| Read one page of a preview as visitors would get it: its status, its headers and its text | site owner | `reslope sites previews page` | `reslope_sites_read` |
| End a preview at once | site owner | `reslope sites previews revoke` | `reslope_sites_write` |
| Send signed messages about a site to an HTTPS address | site owner | `reslope sites webhooks create` | `reslope_sites_write` |
| List the webhooks of a site | site owner | `reslope sites webhooks list` | `reslope_sites_read` |
| Change the address or the events of a webhook, or switch it off and on | site owner | `reslope sites webhooks update` | `reslope_sites_write` |
| Delete a webhook and its log | site owner | `reslope sites webhooks delete` | `reslope_sites_write` |
| Read what was sent to a webhook and how it answered | site owner | `reslope sites webhooks deliveries` | `reslope_sites_read` |
| Send one message again | site owner | `reslope sites webhooks redeliver` | `reslope_sites_write` |
| Read records from the JSON API of another CMS into a collection, as drafts | site owner | `reslope sites imports set` | `reslope_sites_write` |
| List the imports of a site and how each one ended last | site owner | `reslope sites imports list` | `reslope_sites_read` |
| Import now | site owner | `reslope sites imports run` | `reslope_sites_write` |
| Forget an import and its key | site owner | `reslope sites imports delete` | `reslope_sites_write` |
| List the domains whose host names you can bind | site owner | `reslope sites domains` | `reslope_sites_read` |
| Bind a host name from a verified domain to your artifact | site owner | `reslope sites bind` | `reslope_sites_write` |
| Make a host name the main address, or turn it into a staging address and back | site owner | `reslope sites host` | `reslope_sites_write` |
| Take a host name off the artifact | site owner | `reslope sites unbind` | `reslope_sites_write` |
| Serve the exact official version on this host name, without the sandbox of the app | site owner | `reslope sites enable` | `reslope_sites_write` |
| Take a host name offline from the next request | site owner | `reslope sites disable` | `reslope_sites_write` |
| List the links that anybody can open, and which of them are open on the share domain | site owner | `reslope sites shares list` | `reslope_sites_read` |
| Open a public link on the share domain, without the sandbox of the app | site owner | `reslope sites shares enable` | `reslope_sites_write` |
| Take a shared page off the share domain | site owner | `reslope sites shares disable` | `reslope_sites_write` |
| Create a link of its own to one exact version, which anybody can open | site owner | `reslope sites shares create-link` | `reslope_sites_write` |
| Fix a link to another version, or change its mode or its end | site owner | `reslope sites shares update-link` | `reslope_sites_write` |
| End a link for good, here and on the share domain | site owner | `reslope sites shares revoke-link` | `reslope_sites_write` |

## Only in a browser

What gives an agent more power needs a person. What only shows or takes away access is a command.

| Ability | Reason |
| --- | --- |
| Sign in at the identity provider | The identity provider needs the person. |
| Claim artifacts that were made in a browser before signing in | Only that browser holds the proof. |
| Look at an artifact with the eyes: full screen, phone size, side by side | It needs eyes. |
| Browser-only habits: theme, grid or list, recently viewed, unsent drafts | They are stored only in that browser. |
