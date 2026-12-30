#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/// The two things the drawer needs from React Native's touch system. They live in Objective-C
/// because `RCTSurfaceTouchHandler` is not visible from Swift.
@interface BLDTouchHandler : NSObject

/// Sends the touches of `view` to JavaScript. Needed when the view is in a window of its own, where
/// no React Native root view is above it. `offset` is where the view sits in the React Native root.
+ (UIGestureRecognizer *)attachToView:(UIView *)view offset:(CGPoint)offset;

+ (void)detach:(UIGestureRecognizer *)handler fromView:(UIView *)view;

/// Cancels the JavaScript touches of the React Native root above `view`, so a button under the
/// finger does not fire when the finger starts to drag the drawer.
+ (void)cancelTouchesAboveView:(UIView *)view;

@end

NS_ASSUME_NONNULL_END
