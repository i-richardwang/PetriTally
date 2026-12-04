import { Icon, type IconProps } from "./Icon";

export function IconTile({ icon }: { icon: IconProps["icon"] }) {
  return (
    <span aria-hidden className="ui-icon-tile">
      <Icon icon={icon} size={22} />
    </span>
  );
}
