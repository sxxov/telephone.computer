// The UI library's public API (ui-library.md §5.1, §9.1): the only import path for features and
// routes. Components and their prop types, nothing else: no theme, no platform, no scales, no
// `useTheme`, so a screen cannot name a colour or a number. Each folder's own index lists its parts.

export {
  Box,
  Icon,
  Stack,
  Surface,
  Text,
  Touchable,
  type BoxProps,
  type IconProps,
  type StackProps,
  type SurfaceProps,
  type TextProps,
  type TouchableProps,
} from "./primitives";

export {
  ActionArea,
  Button,
  Chip,
  ChipBar,
  IconButton,
  LinkText,
  SegmentedControl,
  Switch,
  useBarActions,
  type ActionAreaProps,
  type BarActionsOptions,
  type ButtonProps,
  type ChipBarProps,
  type ChipProps,
  type IconButtonProps,
  type LinkTextProps,
  type SegmentedControlProps,
  type SwitchProps,
} from "./controls";

export {
  EmptyState,
  FormRow,
  FormSection,
  LetterIndex,
  ListSection,
  ListStatus,
  PagedSection,
  Row,
  SelectionMark,
  type EmptyStateProps,
  type FormRowProps,
  type FormSectionProps,
  type LetterIndexProps,
  type ListSectionProps,
  type ListStatusProps,
  type PagedSectionProps,
  type RowContent,
  type RowProps,
  type SelectionMarkProps,
} from "./lists";

export {
  AddressField,
  MessageInput,
  PhoneNumberField,
  SearchField,
  TextField,
  useSearchHandle,
  type AddressFieldProps,
  type MessageInputProps,
  type PhoneNumberFieldProps,
  type SearchFieldProps,
  type TextFieldProps,
} from "./fields";

export {
  ContextMenu,
  DialogHost,
  dialogs,
  InfoPopover,
  Menu,
  Sheet,
  snackbar,
  SnackbarHost,
  type ChooseOptions,
  type ConfirmOptions,
  type ContextMenuProps,
  type InfoPopoverProps,
  type MenuProps,
  type PromptOptions,
  type SheetProps,
  type TellOptions,
} from "./overlays";

export {
  Avatar,
  Badge,
  BrandLogo,
  HeroIcon,
  IconTile,
  NetworkBadge,
  SpaceIcon,
  type AvatarProps,
  type BadgeProps,
  type BrandLogoProps,
  type HeroIconProps,
  type IconTileProps,
  type NetworkBadgeProps,
  type SpaceIconProps,
} from "./identity";

export {
  Callout,
  PageDots,
  Progress,
  Spinner,
  StepProgress,
  type CalloutProps,
  type PageDotsProps,
  type ProgressProps,
  type SpinnerProps,
  type StepProgressProps,
} from "./feedback";

export {
  BrandPage,
  FlowPage,
  FlowStack,
  FormScreen,
  ListScreen,
  ScreenHeader,
  SelectionBar,
  SheetScreen,
  WebPage,
  type BrandPageProps,
  type FlowPageProps,
  type FormScreenProps,
  type ListScreenProps,
  type ScreenHeaderProps,
  type SelectionBarProps,
  type SheetScreenProps,
  type WebPageProps,
} from "./screens";

export {
  ActionTiles,
  Art,
  BulletList,
  ChoiceCard,
  CodeDisplay,
  IconList,
  PickerHost,
  pickers,
  ProfileHeader,
  SearchablePickerSheet,
  SelectableList,
  SelectedStrip,
  SignInProviders,
  type ActionTilesProps,
  type BulletListProps,
  type ChoiceCardProps,
  type CodeDisplayProps,
  type IconListProps,
  type ProfileHeaderProps,
  type SearchablePickerSheetProps,
  type SelectableListProps,
  type SelectedStripProps,
  type SignInProvidersProps,
} from "./patterns";

export { ChatRow, type ChatRowProps } from "./domain/chats";
export {
  Bubble,
  Composer,
  ConversationHeader,
  InlineSuggestions,
  MediaViewer,
  Timeline,
  type BubbleProps,
  type ComposerProps,
  type ConversationHeaderProps,
  type InlineSuggestionsProps,
  type MediaViewerProps,
  type TimelineProps,
} from "./domain/conversation";
export { MemoryRow, type MemoryRowProps } from "./domain/memories";

// The kit's hooks (`hooks/index.ts` lists them as each lands).
export * from "./hooks";
