#import "BLDTouchHandler.h"

#import <React/RCTSurfaceTouchHandler.h>

@implementation BLDTouchHandler

+ (UIGestureRecognizer *)attachToView:(UIView *)view offset:(CGPoint)offset
{
  RCTSurfaceTouchHandler *handler = [[RCTSurfaceTouchHandler alloc] init];
  handler.viewOriginOffset = offset;
  [handler attachToView:view];
  return handler;
}

+ (void)detach:(UIGestureRecognizer *)handler fromView:(UIView *)view
{
  if ([handler isKindOfClass:[RCTSurfaceTouchHandler class]] && handler.view == view) {
    [(RCTSurfaceTouchHandler *)handler detachFromView:view];
  }
}

+ (void)cancelTouchesAboveView:(UIView *)view
{
  for (UIView *current = view; current != nil; current = current.superview) {
    for (UIGestureRecognizer *recognizer in current.gestureRecognizers) {
      if ([recognizer isKindOfClass:[RCTSurfaceTouchHandler class]] && recognizer.enabled) {
        // Turning a recognizer off and on again cancels the touches it holds.
        recognizer.enabled = NO;
        recognizer.enabled = YES;
      }
    }
  }
}

@end
