use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    /// Absolute paths of the tracks in playlist order.
    pub tracks: Vec<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListeningTrackStat {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: i64,
    pub source: String,
    pub video_id: Option<String>,
    pub thumbnail: Option<String>,
    pub play_count: i64,
    pub listened_seconds: f64,
    pub last_played_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListeningStats {
    pub total_plays: i64,
    pub total_seconds: f64,
    pub unique_tracks: i64,
    pub top_tracks: Vec<ListeningTrackStat>,
}
