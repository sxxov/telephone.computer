export { FlowStack as default } from "@/features/groups/components/flow/FlowStack";

// A step opened without the screens before it (a restored route) still has the welcome under it.
export const unstable_settings = { initialRouteName: "index" };
