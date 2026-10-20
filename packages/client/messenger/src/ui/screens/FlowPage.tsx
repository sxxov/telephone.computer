import type { ReactElement, ReactNode } from "react";
import { ScrollView } from "react-native";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { StepProgress } from "../feedback/StepProgress";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";

export type FlowPageProps = {
  title: string;
  subtitle?: string;
  /** The page's picture, made of the kit's illustration parts. */
  illustration?: ReactElement;
  /** Where the page is in its flow, drawn as step progress. */
  step?: { step: number; count: number };
  children?: ReactNode;
  action: ActionAreaProps;
};

/**
 * One template for every first-run and new-Space step: title, subtitle,
 * illustration, step progress, content and the bottom action. Stub: the
 * parts in a scroll view; UL-16 replaces FirstRunPage and StepFrame with it.
 */
export function FlowPage(props: r<FlowPageProps>) {
  return (
    <>
      <ScrollView contentInsetAdjustmentBehavior="automatic">
        <Stack gap="section" padding={{ horizontal: "screenMargin" }}>
          {props.step === undefined ? null : (
            <StepProgress step={props.step.step} count={props.step.count} />
          )}
          {props.illustration}
          <Stack gap="item">
            <Text textStyle="screenTitle" heading>
              {props.title}
            </Text>
            {props.subtitle === undefined ? null : (
              <Text textStyle="body" tone="secondary">
                {props.subtitle}
              </Text>
            )}
          </Stack>
          {props.children}
        </Stack>
      </ScrollView>
      <ActionArea {...props.action} />
    </>
  );
}
