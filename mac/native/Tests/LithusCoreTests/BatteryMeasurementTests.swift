import Foundation
import XCTest
@testable import LithusCore

final class BatteryMeasurementTests: XCTestCase {
    func testDecodesStatusWithDeviceSessionAndResult() throws {
        let data = Data("""
        {
          "adbAvailable": true,
          "devices": [{"serial":"emulator-5554","state":"device","model":"Pixel","transport":"2"}],
          "session": {"serial":"emulator-5554","startedAt":1798347699000},
          "lastResult": {
            "serial":"emulator-5554","status":"ok","measuredAt":1798351299000,"minDurationMs":900000,
            "estimatedMah":1,"capacityMah":4800,"timeOnBatteryMs":3600000,"timeOnExternalPowerMs":1800000,"uid":"u0a173",
            "startClockTime":"2026-12-27-13-01-39","currentlyOnBattery":false,
            "percentOfCapacity":0.0208333333333333,"percentPer24Hours":0.5,"meetsGoal":true
          }
        }
        """.utf8)
        let status = try JSONDecoder().decode(BatteryStatusResponse.self, from: data)
        XCTAssertTrue(status.adbAvailable)
        XCTAssertEqual(status.devices.map(\.serial), ["emulator-5554"])
        XCTAssertEqual(status.session?.startedAt, 1798347699000)
        let result = try XCTUnwrap(status.lastResult)
        XCTAssertEqual(result.status, .ok)
        XCTAssertEqual(result.percentPer24Hours, 0.5)
        XCTAssertEqual(result.meetsGoal, true)
        XCTAssertEqual(result.uid, "u0a173")
        XCTAssertEqual(result.timeOnBatteryMs, 3_600_000)
        XCTAssertEqual(result.timeOnExternalPowerMs, 1_800_000)
        XCTAssertNil(result.statsResetAtMs)
        XCTAssertEqual(result.estimatedMah, 1)
        XCTAssertEqual(result.capacityMah, 4800)
        XCTAssertEqual(result.currentlyOnBattery, false)
    }

    func testDecodesPartialReadingWithoutGoalVerdict() throws {
        let data = Data(#"{"serial":"emulator-5554","status":"ok","measuredAt":1798351299000,"minDurationMs":900000,"statsResetAtMs":1798347700000,"percentPer24Hours":0.5}"#.utf8)
        let result = try JSONDecoder().decode(BatteryMeasurementResult.self, from: data)
        XCTAssertEqual(result.statsResetAtMs, 1_798_347_700_000)
        XCTAssertEqual(result.percentPer24Hours, 0.5)
        XCTAssertNil(result.meetsGoal)
    }

    func testDecodesIdleStatusWhenADBIsUnavailable() throws {
        let data = Data(#"{"adbAvailable":false,"devices":[],"session":null,"lastResult":null}"#.utf8)
        let status = try JSONDecoder().decode(BatteryStatusResponse.self, from: data)
        XCTAssertFalse(status.adbAvailable)
        XCTAssertTrue(status.devices.isEmpty)
        XCTAssertNil(status.session)
        XCTAssertNil(status.lastResult)
    }

    func testDecodesNonNumericResultsWithOptionalRawFigures() throws {
        let cases: [(String, BatteryMeasurementResult.Status)] = [
            ("too_short", .tooShort), ("reset", .reset), ("missing_data", .missingData), ("missing_app", .missingApp),
        ]
        for (wireValue, expected) in cases {
            let data = Data("""
            {"serial":"emulator-5554","status":"\(wireValue)","measuredAt":1798351299000,"minDurationMs":900000,
            "timeOnBatteryMs":2000,"reason":"No daily estimate"}
            """.utf8)
            let result = try JSONDecoder().decode(BatteryMeasurementResult.self, from: data)
            XCTAssertEqual(result.status, expected)
            XCTAssertEqual(result.timeOnBatteryMs, 2000)
            XCTAssertNil(result.timeOnExternalPowerMs)
            XCTAssertNil(result.statsResetAtMs)
            XCTAssertEqual(result.reason, "No daily estimate")
            XCTAssertNil(result.estimatedMah)
            XCTAssertNil(result.percentPer24Hours)
            XCTAssertNil(result.meetsGoal)
            XCTAssertNil(result.dailyRateLabel)
        }
    }

    func testDailyRateDistinguishesSmallPositiveValuesFromZero() throws {
        for (percent, shown) in [(0.00001, 0.01), (0.0, 0.0), (0.01, 0.01)] {
            let data = Data("""
            {"serial":"emulator-5554","status":"ok","measuredAt":1798351299000,"minDurationMs":900000,
            "percentPer24Hours":\(percent)}
            """.utf8)
            let result = try JSONDecoder().decode(BatteryMeasurementResult.self, from: data)
            let prefix = percent > 0 && percent < 0.01 ? "< " : ""
            XCTAssertEqual(result.dailyRateLabel, "\(prefix)\(shown.formatted(.number.precision(.fractionLength(2))))% / 24h")
        }
    }
}
