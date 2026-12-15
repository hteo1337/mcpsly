import type { PluginScreenProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { ScrollView, SidebarRow } from "@getpaseo/plugin/client/ui";
import { McpslySettingsScreen } from "./settings-screen";

export const MCPSLY_SCREEN_ID = "mcpsly";

export function McpslySidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Plug"
      active={currentScreen?.screenId === MCPSLY_SCREEN_ID}
      onPress={() => openScreen({ screenId: MCPSLY_SCREEN_ID })}
    />
  );
}

export function McpslyFullScreen(props: PluginScreenProps) {
  const compact = props.layout.compact;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }}
      contentContainerStyle={{
        padding: compact ? 16 : 24,
        paddingBottom: compact ? 32 : 36,
        maxWidth: 780,
        width: "100%",
        alignSelf: "center",
      }}
      keyboardShouldPersistTaps="handled"
    >
      <McpslySettingsScreen {...props} />
    </ScrollView>
  );
}
