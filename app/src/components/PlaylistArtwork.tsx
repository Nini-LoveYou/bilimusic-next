import { isLikedPlaylist, playlistCoverUrl, type MusicPlaylist } from "../playlistStore";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";

/**
 * 歌单封面：喜欢歌单走渐变爱心，其余取用户封面或第一首有图的曲目。
 * 歌单详情、歌单列表和首页都在用，所以单独拆出来。
 */
export function PlaylistArtwork({
  playlist,
  className,
}: {
  playlist: MusicPlaylist;
  className: string;
}) {
  if (isLikedPlaylist(playlist)) {
    return (
      <span className={`liked-playlist-cover ${className}`.trim()} aria-hidden="true">
        <Icon name="heart" />
      </span>
    );
  }
  return (
    <RemoteArtwork
      className={className}
      src={playlistCoverUrl(playlist)}
      fallbackIcon="playlist"
      variant="card"
    />
  );
}
