using System.Net;
using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class ApiClientTests
{
    const string Key = "SECRETKEY";

    static (ApiClient client, FakeHandler handler) Make(
        string url = "https://x.test", string key = Key, TimeSpan? timeout = null, long? staticId = null)
    {
        var h = new FakeHandler();
        return (new ApiClient(new HttpClient(h), () => (url, key, staticId), timeout), h);
    }

    const string MeJson = """{"memberId":1,"displayName":"Billy","groupId":2,"isLeader":true,"announcePost":true,"memberCount":3,"dmOnCount":2,"notifyChannel":true,"notifyDm":false}""";

    [Fact]
    public async Task SendsBearerKeyAndTrimsTrailingSlash()
    {
        var (c, h) = Make("https://x.test/");
        h.Body = MeJson;
        var r = await c.GetMeAsync();
        Assert.True(r.Ok);
        Assert.Equal("https://x.test/api/me", h.Url);
        Assert.Equal("Bearer " + Key, h.Authorization);
        Assert.Equal("Billy", r.Value!.DisplayName);
        Assert.True(r.Value.IsLeader);
        Assert.Equal(2, r.Value.DmOnCount);
        Assert.True(r.Value.NotifyChannel);
        Assert.False(r.Value.NotifyDm);
    }

    [Fact]
    public async Task XStaticIsSentOnlyWhenAStaticIsChosen()
    {
        var (c, h) = Make(staticId: 7);
        h.Body = MeJson;
        await c.GetMeAsync();
        Assert.Equal("7", h.StaticHeader);

        var (c2, h2) = Make();
        h2.Body = MeJson;
        await c2.GetMeAsync();
        Assert.Null(h2.StaticHeader);
    }

    [Fact]
    public async Task GetWeekBuildsTheQueryAndParsesTheBody()
    {
        var (c, h) = Make();
        h.Body = """{"me":1,"members":[{"id":1,"displayName":"Billy"}],"mine":[11],"availability":{"11":[1,2]},"raids":[{"id":5,"startSlot":11,"endSlot":13,"title":"prog","dutyName":null,"status":"confirmed"}]}""";
        var r = await c.GetWeekAsync(10, 20);
        Assert.Equal("https://x.test/api/week?from=10&to=20", h.Url);
        Assert.Equal("GET", h.Method);
        Assert.Equal(new long[] { 11 }, r.Value!.Mine);
        Assert.Equal(new long[] { 1, 2 }, r.Value.Availability["11"]);
        Assert.Equal("prog", r.Value.Raids[0].Title);
        Assert.Null(r.Value.Raids[0].DutyName);
    }

    [Fact]
    public async Task PutAvailabilitySendsTheExactBody()
    {
        var (c, h) = Make();
        h.Body = """{"ok":true}""";
        var r = await c.PutAvailabilityAsync(10, 20, new long[] { 11, 12 });
        Assert.True(r.Ok);
        Assert.Equal("PUT", h.Method);
        Assert.Equal("https://x.test/api/availability", h.Url);
        Assert.Equal("""{"from":10,"to":20,"slots":[11,12]}""", h.RequestBody);
    }

    [Fact]
    public async Task CreateRaidSendsOnlyTheSpecFieldsAndParsesTheAnswer()
    {
        var (c, h) = Make();
        h.Body = """{"raid":{"id":7,"startSlot":100,"endSlot":102,"title":"t","dutyName":null,"status":"confirmed"},"dmFailed":["Bo"]}""";
        var r = await c.CreateRaidAsync(new CreateRaidRequest(100, 102, "t", null, null));
        Assert.Equal("POST", h.Method);
        Assert.Equal("https://x.test/api/raids", h.Url);
        Assert.Equal("""{"startSlot":100,"endSlot":102,"title":"t"}""", h.RequestBody);
        Assert.Equal(7, r.Value!.Raid.Id);
        Assert.Equal(new[] { "Bo" }, r.Value.DmFailed);

        await c.CreateRaidAsync(new CreateRaidRequest(100, 102, "t", 9, "P9S"));
        Assert.Equal("""{"startSlot":100,"endSlot":102,"title":"t","dutyId":9,"dutyName":"P9S"}""", h.RequestBody);
    }

    [Fact]
    public async Task CancelRaidUsesDelete()
    {
        var (c, h) = Make();
        h.Body = """{"raid":{"id":7,"startSlot":1,"endSlot":2,"title":null,"dutyName":null,"status":"cancelled"},"dmFailed":[]}""";
        var r = await c.CancelRaidAsync(7);
        Assert.Equal("DELETE", h.Method);
        Assert.Equal("https://x.test/api/raids/7", h.Url);
        Assert.Equal("cancelled", r.Value!.Raid.Status);
    }

    [Fact]
    public async Task WorkerErrorBecomesApiError()
    {
        var (c, h) = Make();
        h.Status = HttpStatusCode.Conflict;
        h.Body = """{"error":"raid_overlaps","message":"This overlaps a confirmed raid (id 3). Cancel it first."}""";
        var r = await c.CreateRaidAsync(new CreateRaidRequest(1, 2, null, null, null));
        Assert.False(r.Ok);
        Assert.Equal(new ApiError(409, "raid_overlaps", "This overlaps a confirmed raid (id 3). Cancel it first."), r.Error);

        h.Status = HttpStatusCode.Unauthorized;
        h.Body = """{"error":"unauthorized","message":"Missing or invalid member key."}""";
        var me = await c.GetMeAsync();
        Assert.Equal(401, me.Error!.Status);
        Assert.Equal("unauthorized", me.Error.Code);
    }

    [Theory]
    [InlineData("", Key)]
    [InlineData("https://x.test", "")]
    [InlineData("   ", Key)]
    [InlineData("not a url", Key)]
    [InlineData("http://x.test", Key)] // https only
    public async Task EmptyOrInvalidSettingsGiveNotConfiguredAndSendNothing(string url, string key)
    {
        var (c, h) = Make(url, key);
        var r = await c.GetMeAsync();
        Assert.Equal("not_configured", r.Error!.Code);
        Assert.Equal(0, h.RequestCount);
    }

    [Fact]
    public async Task OfflineGivesNetwork()
    {
        var (c, h) = Make();
        h.Throw = new HttpRequestException("boom https://x.test " + Key);
        var r = await c.GetMeAsync();
        Assert.Equal("network", r.Error!.Code);
        Assert.Equal(0, r.Error.Status);
        Assert.DoesNotContain(Key, r.Error.Message);
    }

    [Fact]
    public async Task SlowServerGivesTimeout()
    {
        var (c, h) = Make(timeout: TimeSpan.FromMilliseconds(20));
        h.Delay = TimeSpan.FromMilliseconds(500);
        var r = await c.GetMeAsync();
        Assert.Equal("timeout", r.Error!.Code);
    }

    [Theory]
    [InlineData(HttpStatusCode.OK, "<html>nope</html>")]
    [InlineData(HttpStatusCode.InternalServerError, "<html>nope</html>")]
    [InlineData(HttpStatusCode.BadGateway, """{"unrelated":true}""")]
    [InlineData(HttpStatusCode.OK, "")]
    public async Task GarbageBodiesGiveBadResponseWithoutThrowing(HttpStatusCode status, string body)
    {
        var (c, h) = Make();
        h.Status = status;
        h.Body = body;
        var r = await c.GetMeAsync();
        Assert.Equal("bad_response", r.Error!.Code);
        Assert.DoesNotContain(Key, r.Error.Message);
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"ok":true}""")]
    [InlineData("[]")]
    [InlineData("null")]
    public async Task WrongShapeOn200GivesBadResponseNotNullFields(string body)
    {
        var (c, h) = Make();
        h.Body = body;
        Assert.Equal("bad_response", (await c.GetMeAsync()).Error!.Code);
        Assert.Equal("bad_response", (await c.GetWeekAsync(1, 2)).Error!.Code);
        Assert.Equal("bad_response", (await c.CreateRaidAsync(new CreateRaidRequest(1, 2, null, null, null))).Error!.Code);
        Assert.Equal("bad_response", (await c.CancelRaidAsync(1)).Error!.Code);
    }

    [Fact]
    public async Task PutWithAnUnexpectedBodyIsBadResponse()
    {
        var (c, h) = Make();
        h.Body = "{}";
        Assert.Equal("bad_response", (await c.PutAvailabilityAsync(1, 2, new long[0])).Error!.Code);
    }

    [Fact]
    public async Task MeWithoutTheNotifyFieldsIsBadResponse()
    {
        var (c, h) = Make();
        h.Body = """{"memberId":1,"displayName":"Billy","groupId":2,"isLeader":true,"announcePost":true,"memberCount":3,"dmOnCount":2}""";
        Assert.Equal("bad_response", (await c.GetMeAsync()).Error!.Code);
    }

    [Fact]
    public async Task SetNotifySendsOnlyTheGivenFields()
    {
        var (c, h) = Make();
        h.Body = MeJson;
        var r = await c.SetNotifyAsync(null, false);
        Assert.Equal("PUT", h.Method);
        Assert.Equal("https://x.test/api/notify", h.Url);
        Assert.Equal("""{"dm":false}""", h.RequestBody);
        Assert.Equal("Billy", r.Value!.DisplayName);

        await c.SetNotifyAsync(true, null);
        Assert.Equal("""{"channel":true}""", h.RequestBody);
        await c.SetNotifyAsync(false, true);
        Assert.Equal("""{"channel":false,"dm":true}""", h.RequestBody);
    }

    [Fact]
    public async Task SetNotifyWithNothingToSetSendsNothing()
    {
        var (c, h) = Make();
        var r = await c.SetNotifyAsync(null, null);
        Assert.False(r.Ok);
        Assert.Equal(0, h.RequestCount);
    }

    [Fact]
    public async Task RemindPostsToTheRaidAndParsesTheAnswer()
    {
        var (c, h) = Make();
        h.Body = """{"raid":{"id":7,"startSlot":1,"endSlot":2,"title":null,"dutyName":null,"status":"confirmed"},"dmFailed":["Bo"]}""";
        var r = await c.RemindRaidAsync(7);
        Assert.Equal("POST", h.Method);
        Assert.Equal("https://x.test/api/raids/7/remind", h.Url);
        Assert.Null(h.RequestBody);
        Assert.Equal(new[] { "Bo" }, r.Value!.DmFailed);
    }

    [Fact]
    public async Task RemindMapsTheRaidOverError()
    {
        var (c, h) = Make();
        h.Status = HttpStatusCode.Conflict;
        h.Body = """{"error":"raid_over","message":"This raid has already ended."}""";
        var r = await c.RemindRaidAsync(7);
        Assert.Equal(new ApiError(409, "raid_over", "This raid has already ended."), r.Error);
    }
}

public class RedesignClientTests
{
    static (ApiClient client, FakeHandler handler) Make(long? staticId = 7)
    {
        var h = new FakeHandler();
        return (new ApiClient(new HttpClient(h), () => ("https://x.test", "TOKEN", staticId)), h);
    }

    [Fact]
    public async Task OverviewIsASessionCallWithTheRangeAndParsesRaids()
    {
        var (c, h) = Make();
        h.Body = """{"raids":[{"groupId":3,"id":9,"startSlot":100,"endSlot":103,"title":"prog","dutyName":null}]}""";
        var r = await c.GetOverviewAsync(90, 200);
        Assert.True(r.Ok);
        Assert.Equal("GET", h.Method);
        Assert.Equal("https://x.test/api/overview?from=90&to=200", h.Url);
        Assert.Null(h.StaticHeader);
        Assert.Equal(new OverviewRaid(3, 9, 100, 103, "prog", null), r.Value!.Raids[0]);
    }

    [Fact]
    public async Task LeaveIsADeleteOnTheMembershipWithoutXStatic()
    {
        var (c, h) = Make();
        h.Body = """{"groupId":3,"joined":false}""";
        var r = await c.LeaveStaticAsync(3);
        Assert.True(r.Ok);
        Assert.True(r.Value);
        Assert.Equal("DELETE", h.Method);
        Assert.Equal("https://x.test/api/statics/3/membership", h.Url);
        Assert.Null(h.StaticHeader);
    }

    [Fact]
    public async Task LeaveReportsAWorkerError()
    {
        var (c, h) = Make();
        h.Status = System.Net.HttpStatusCode.NotFound;
        h.Body = """{"error":"not_found","message":"No such static."}""";
        var r = await c.LeaveStaticAsync(99);
        Assert.False(r.Ok);
        Assert.Equal("not_found", r.Error!.Code);
    }

    [Fact]
    public async Task StaticsCarryIsLeaderAndAMissingFlagMeansFalse()
    {
        var (c, h) = Make();
        h.Body = """{"statics":[{"groupId":1,"name":"A","joined":true,"isLeader":true},{"groupId":2,"name":"B","joined":false}]}""";
        var r = await c.GetStaticsAsync();
        Assert.True(r.Value!.Statics[0].IsLeader);
        Assert.False(r.Value.Statics[1].IsLeader);
    }

    [Fact]
    public async Task WeekMembersCarryIsLeader()
    {
        var (c, h) = Make();
        h.Body = """{"me":1,"members":[{"id":1,"displayName":"A","isLeader":true},{"id":2,"displayName":"B","isLeader":false}],"mine":[],"availability":{},"raids":[]}""";
        var r = await c.GetWeekAsync(0, 10);
        Assert.True(r.Value!.Members[0].IsLeader);
        Assert.False(r.Value.Members[1].IsLeader);
    }

    [Fact]
    public async Task JoinStillParsesTheWorkersAnswerThatHasNoIsLeader()
    {
        var (c, h) = Make();
        h.Body = """{"groupId":3,"name":"Static 3","joined":true}""";
        var r = await c.JoinStaticAsync(3);
        Assert.True(r.Ok);
        Assert.False(r.Value!.IsLeader);
    }
}
