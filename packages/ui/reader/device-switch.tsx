import { Monitor, Smartphone, Tablet } from "lucide-react";
import { Segmented } from "../design";
import { useUi } from "../runtime";

const DEVICES = { desktop: ["Desktop", Monitor], tablet: ["Tablet", Tablet], mobile: ["Mobile", Smartphone] } as const;
export type Device = keyof typeof DEVICES;

export function DeviceSwitch({ device, setDevice }: { device: Device; setDevice: (device: Device) => void }) {
  const { t } = useUi();
  const options = Object.entries(DEVICES).map(([value, [label, Icon]]) => ({ value, label: t(label), icon: <Icon size={14} aria-hidden="true" />, iconOnly: true }));
  return <span className="device-switch">
    <Segmented aria-label={t("Preview device")} value={device} onValueChange={value => setDevice(value as Device)} options={options} />
  </span>;
}
