import { ProviderIcon } from "./ProviderIcon";
import { Select, type SelectOption } from "./Select";
import { isCloud } from "../core/localModel";

type Props = {
  value: string;
  options: readonly string[];
  disabled?: boolean;
  onChange: (provider: string) => void;
  say: (en: string, zh: string) => string;
  labelId?: string;
};

export function ProviderSelect({ value, options, disabled, onChange, say, labelId }: Props) {
  const items: SelectOption[] = options.map((name) => ({
    value: name,
    label: name,
    badge: isCloud(name) ? say("Cloud", "云端") : say("Local", "本机"),
    meta: isCloud(name) ? say("Cloud API", "云端 API") : say("Local", "本机"),
    icon: <ProviderIcon provider={name} size={16} />,
  }));

  return (
    <Select
      value={value}
      options={items}
      disabled={disabled}
      onChange={onChange}
      ariaLabelledBy={labelId}
    />
  );
}
