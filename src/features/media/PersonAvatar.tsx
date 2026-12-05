import { Avatar, type AvatarProps } from "@mantine/core";
import { IconUser } from "@tabler/icons-react";
import { mediaUrls, type ProfilePhoto } from "../../api/media";

interface PersonAvatarProps extends Omit<AvatarProps, "src"> {
  photo: ProfilePhoto | null;
  name: string;
}

/** The profile photo of a person (spec 5.1), or a silhouette. */
export function PersonAvatar({ photo, name, ...props }: PersonAvatarProps) {
  return (
    <Avatar
      src={photo ? mediaUrls.avatar(photo.key, photo.crop) : null}
      alt={name}
      radius="50%"
      {...props}
    >
      <IconUser size="60%" stroke={1.5} />
    </Avatar>
  );
}
