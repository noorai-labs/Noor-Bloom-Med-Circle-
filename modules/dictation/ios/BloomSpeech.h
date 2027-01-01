#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, BloomUnpackResult) {
  BloomUnpackResultDone,
  BloomUnpackResultDamaged,
  BloomUnpackResultNoSpace,
};

/// The bridge to tinyasr.h. Use one instance from one serial queue. Results are JSON.
@interface BloomSpeech : NSObject

@property(class, nonatomic, readonly) BOOL isBuilt NS_SWIFT_NAME(isBuilt);

+ (BloomUnpackResult)unpack:(NSString *)gzip to:(NSString *)path NS_SWIFT_NAME(unpack(_:to:));

- (BOOL)loadModel:(NSString *)model vad:(NSString *)vad NS_SWIFT_NAME(load(model:vad:));
- (BOOL)openLanguage:(NSString *)language NS_SWIFT_NAME(open(language:));
- (nullable NSString *)push:(const float *)pcm count:(NSInteger)count NS_SWIFT_NAME(push(_:count:));
- (nullable NSString *)finish NS_SWIFT_NAME(finish());
- (void)closeSession NS_SWIFT_NAME(closeSession());
- (void)unload NS_SWIFT_NAME(unload());

@end

NS_ASSUME_NONNULL_END
