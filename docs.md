# Hibiki 2.0 --- YouTube Music Unofficial API Notes

> Reference notes for integrating
> [`ytmusicapi`](https://ytmusicapi.readthedocs.io/en/stable/) into
> Hibiki 2.0.
>
> **Important:** `ytmusicapi` is an unofficial Python library. It
> emulates requests made by the YouTube Music web client; it is not an
> official Google/YouTube API. Its behavior, response fields, and
> compatibility can change without notice. Review Google's terms and
> applicable content rights before shipping features.

## 1. What this library is for

`ytmusicapi` provides Python methods for interacting with YouTube Music,
including:

-   Searching songs, videos, albums, artists, playlists, and other
    supported result types.
-   Reading song, album, artist, and playlist metadata.
-   Reading a user's library and playlists when authenticated.
-   Managing supported library and playlist actions.
-   Browsing charts, home recommendations, and explore pages.

It does **not** provide a stable, official playback/download API.
Metadata access, playback, and downloading are separate concerns. Do not
assume that OAuth access grants permission to download or redistribute
audio.

Official project documentation:
<https://ytmusicapi.readthedocs.io/en/stable/>

## 2. Install

``` bash
python -m pip install ytmusicapi
```

Check the installed version:

``` bash
python -c "import ytmusicapi; print(ytmusicapi.__version__)"
```

Pin and test a known version in Hibiki's build environment. Avoid
assuming that an arbitrary future release will preserve the same
response schema.

## 3. Basic client

Unauthenticated requests can be used for public browsing/search where
supported:

``` python
from ytmusicapi import YTMusic

yt = YTMusic()
results = yt.search("Hatsune Miku", filter="songs", limit=10)
```

For region-aware browsing, resolve the country code from YouTube's own IP-based
response (`https://music.youtube.com/sw.js_data`, value `yt.sw.adr` → `id`),
pass it as `YTMusic(location=country)`, and use it for `get_charts(country)`.
Hibiki builds its automatic Home feed from the regional trending chart playlist
(`get_charts` + `get_playlist`), `get_home()`, and `get_explore()` (new
releases, trending tracks, and new music videos), deduplicating items across
sections. No third-party IP lookup service is needed.

For authenticated user-library operations, initialize the client using
the authentication method documented by the installed `ytmusicapi`
version.

## 4. Authentication

The stable documentation describes OAuth using Google OAuth credentials
configured for **TVs and Limited Input devices**. The setup requires an
OAuth Client ID and Client Secret from a Google Cloud project and uses
Google's device authorization flow.

Documentation: - Setup:
<https://ytmusicapi.readthedocs.io/en/stable/setup/> - OAuth reference:
<https://ytmusicapi.readthedocs.io/en/stable/reference/>

Typical documented initialization pattern:

``` python
from ytmusicapi import YTMusic, OAuthCredentials

yt = YTMusic(
    "oauth.json",
    oauth_credentials=OAuthCredentials(
        client_id="YOUR_CLIENT_ID",
        client_secret="YOUR_CLIENT_SECRET",
    ),
)
```

The exact setup and token lifecycle should follow the installed
version's documentation. Do not copy tokens into frontend state, logs,
crash reports, or Hibiki's remote metadata service. Store secrets using
the operating system's credential store where possible.

**Desktop UX note:** The documented device flow displays a verification
URL and user code. The user completes sign-in in their normal external
browser. This is not the same as an Authorization Code + PKCE redirect
back into Tauri.

**Credential note:** A desktop binary cannot keep a bundled client
secret confidential. Do not treat a secret embedded in a distributed
application as a protected secret. Review Google's OAuth policies and
the credential type's requirements before public distribution.

## 5. Main API methods

The following are `YTMusic` Python methods, not HTTP REST endpoints.

### Search

``` python
yt.search(query, filter=None, scope=None, limit=20, ignore_spelling=False)
```

Examples:

``` python
songs = yt.search("Melt Hatsune Miku", filter="songs", limit=10)
artists = yt.search("Hatsune Miku", filter="artists", limit=10)
albums = yt.search("World is Mine", filter="albums", limit=10)
playlists = yt.search("Vocaloid classics", filter="playlists", limit=10)
```

Search result fields depend on result type. Common fields include
titles, artists, thumbnails, `videoId`, `browseId`, `playlistId`, and
result category/type. Check each result before reading optional fields.

### Song details

``` python
song = yt.get_song(video_id)
```

Useful fields can include video ID, title, artists, album, duration,
thumbnails, and other YouTube Music metadata. Response structure may
vary by content type.

### Album details

``` python
album = yt.get_album(browse_id)
```

An album response can include title, artists, year, track count,
duration, thumbnails, description, audio playlist ID, and track list.

### Artist details

``` python
artist = yt.get_artist(channel_id)
```

An artist response can include name, description, thumbnails, top songs,
albums, singles, videos, and related artists. The returned object may
contain browse IDs and parameters used to request full release lists.

### Full artist releases

``` python
releases = yt.get_artist_albums(
    channel_id,
    params,
    limit=100,
    order="Recency",
)
```

Use the `channelId`/browse ID and `params` returned by `get_artist()`.
Supported ordering values documented by the library include `Recency`,
`Popularity`, and `Alphabetical order`.

### Playlist details

``` python
playlist = yt.get_playlist(playlist_id, limit=100)
```

A playlist response can include title, author, thumbnails, track count,
and tracks. Pagination/continuation behavior depends on the method and
response; check the reference for the installed version.

## 6. Authenticated library methods

These methods require an authenticated client and access to the
corresponding account data.

``` python
library_songs = yt.get_library_songs(limit=25)
library_albums = yt.get_library_albums(limit=25)
library_artists = yt.get_library_artists(limit=25)
library_playlists = yt.get_library_playlists(limit=25)
liked_songs = yt.get_liked_songs(limit=25)
history = yt.get_history()
```

Useful distinctions:

-   `get_library_songs()` returns songs in the user's library; liked
    songs are handled separately.
-   `get_liked_songs()` reads the liked-songs collection.
-   `get_library_playlists()` lists playlists in the user's library.
-   `get_history()` reads account listening history. Treat this as
    sensitive personal data and do not sync it to Hibiki servers by
    default.

Consult the library reference for current parameters, pagination, and
supported ordering:
<https://ytmusicapi.readthedocs.io/en/stable/reference/library.html>

## 7. Playlist and library actions

The library exposes methods for supported account actions, such as:

-   `rate_song()` --- rate/like/dislike a song.
-   `edit_song_library_status()` --- add/remove a song from the library
    where supported.
-   `rate_playlist()` --- rate or manage supported playlist/album
    library status.
-   `subscribe_artists()` --- subscribe to artists.
-   `create_playlist()` --- create a playlist.
-   `edit_playlist()` --- edit playlist details.
-   `delete_playlist()` --- delete a playlist.
-   `add_playlist_items()` --- add items to a playlist.
-   `remove_playlist_items()` --- remove playlist items.
-   `move_playlist_items()` --- reorder playlist items.

Check exact signatures and required feedback tokens in the current
reference before implementing. Some actions require opaque tokens
returned by YouTube Music responses; do not fabricate them.

FAQ: <https://ytmusicapi.readthedocs.io/en/stable/faq.html>

## 8. Recommended Hibiki sidecar boundary

Keep the Python library behind a narrow Rust-managed interface. React
should never receive OAuth tokens or raw credential files.

Suggested internal operations:

  Hibiki operation          Python method
  ------------------------- -----------------------------------
  `search`                  `YTMusic.search()`
  `get_song`                `YTMusic.get_song()`
  `get_album`               `YTMusic.get_album()`
  `get_artist`              `YTMusic.get_artist()`
  `get_artist_releases`     `YTMusic.get_artist_albums()`
  `get_playlist`            `YTMusic.get_playlist()`
  `get_library_songs`       `YTMusic.get_library_songs()`
  `get_library_albums`      `YTMusic.get_library_albums()`
  `get_library_playlists`   `YTMusic.get_library_playlists()`
  `get_liked_songs`         `YTMusic.get_liked_songs()`

Example JSON-RPC-style request over the sidecar's stdin:

``` json
{
  "id": 42,
  "method": "search",
  "params": {
    "query": "Hatsune Miku",
    "filter": "songs",
    "limit": 10
  }
}
```

Example response:

``` json
{
  "id": 42,
  "result": {
    "items": []
  },
  "error": null
}
```

This JSON-RPC envelope is a **Hibiki internal protocol proposal**, not a
protocol provided by `ytmusicapi`.

Implementation rules:

1.  Rust starts/stops the sidecar and owns its lifecycle.
2.  Use one request ID per request; match responses to requests.
3.  Keep stdout exclusively for protocol messages; send logs to stderr.
4.  Validate request method names and parameters.
5.  Apply request timeouts and handle sidecar crashes/restarts.
6.  Return normalized errors; do not expose tracebacks or secrets to
    React.
7.  Keep OAuth tokens in OS credential storage or a protected
    sidecar-owned store.
8.  Do not send tokens, listening history, or account identifiers to
    Hibiki's public metadata backend.

## 9. Normalize metadata before saving it

Do not persist raw `ytmusicapi` responses as Hibiki's permanent database
schema. YouTube's internal response shape can change.

Suggested normalized track record:

``` json
{
  "title": "Example Track",
  "artists": [
    {
      "name": "Example Artist",
      "youtube_music_channel_id": "CHANNEL_ID"
    }
  ],
  "album": {
    "title": "Example Album",
    "youtube_music_browse_id": "BROWSE_ID"
  },
  "duration_ms": 215000,
  "source": "youtube_music",
  "external_ids": {
    "youtube_music_video_id": "VIDEO_ID"
  },
  "artwork": [
    {
      "url": "https://example.invalid/thumbnail",
      "width": 544,
      "height": 544
    }
  ]
}
```

The values above are illustrative placeholders, not real IDs or URLs.

Recommendations:

-   Use Hibiki's own internal IDs as primary keys.
-   Store YouTube Music IDs as source-specific external identifiers.
-   Keep artist credits as a list; a track can have multiple artists.
-   Treat duration and release dates as optional/uncertain where absent.
-   Store artwork URLs as references and cache artwork locally under
    Hibiki's cache policy.
-   Revalidate remote URLs before fetching; do not trust arbitrary URLs
    from response data.
-   Preserve source attribution and retrieval timestamps where
    appropriate.

## 10. Reliability, privacy, and compliance

-   This is an unofficial integration and may break when YouTube Music
    changes its web client.
-   Add retries with backoff for transient network errors, but do not
    aggressively poll.
-   Handle missing fields and unknown result types defensively.
-   Keep user library, playlists, and listening history local unless the
    user explicitly opts into a clearly described sync.
-   Do not log OAuth tokens, cookies, verification codes, private
    playlist contents, or listening history.
-   Provide a clear Disconnect action and remove locally stored
    credentials when disconnected.
-   Do not claim that OAuth authorization grants permission to download,
    extract, or redistribute audio.
-   Use audio files from sources the user is authorized to download or
    import. Respect service terms, copyright, and applicable law.

## 11. Official documentation links

-   Main documentation: <https://ytmusicapi.readthedocs.io/en/stable/>
-   Setup and authentication:
    <https://ytmusicapi.readthedocs.io/en/stable/setup/>
-   API reference:
    <https://ytmusicapi.readthedocs.io/en/stable/reference/>
-   Browsing reference:
    <https://ytmusicapi.readthedocs.io/en/stable/reference/browsing.html>
-   Library reference:
    <https://ytmusicapi.readthedocs.io/en/stable/reference/library.html>
-   FAQ: <https://ytmusicapi.readthedocs.io/en/stable/faq.html>
-   Source repository: <https://github.com/sigma67/ytmusicapi>

------------------------------------------------------------------------

**Document purpose:** an integration guide for Hibiki 2.0, not a
replacement for the live `ytmusicapi` reference. Always verify method
signatures and authentication behavior against the exact version pinned
by the project.
