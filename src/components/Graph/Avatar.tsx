import { avatarColor, initials } from "./avatarColor";

interface Props {
  name: string;
  email: string;
  size?: number;
}

export default function Avatar({ name, email, size = 20 }: Props) {
  return (
    <span
      className="avatar"
      title={name}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.45),
        background: avatarColor(email),
      }}
    >
      {initials(name)}
    </span>
  );
}
