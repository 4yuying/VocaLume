// Read-only capacity observation on macOS. Never delete or purge storage.
#import <Foundation/Foundation.h>
int main(void) {
    @autoreleasepool {
        NSURL *url=[NSURL fileURLWithPath:@"/System/Volumes/Data"];
        for(NSURLResourceKey key in @[NSURLVolumeAvailableCapacityKey,NSURLVolumeAvailableCapacityForImportantUsageKey,NSURLVolumeAvailableCapacityForOpportunisticUsageKey]) {
            NSNumber *value=nil;
            if([url getResourceValue:&value forKey:key error:NULL] && value)
                printf("%s %lld\n",[key UTF8String],value.longLongValue);
        }
    }
    return 0;
}
